// AWS - Gateway (ESP32-S3, Room 1)
// Local sensors: GP2Y1014AU0F (PM2.5), MQ-135 (gas)   Actuator: SG90 servo gauge
// Radio:         ESP-NOW receive + ACK, plus 2 simulated nodes (IDs 101, 102)
// Cloud:         STUBBED - records are printed with Serial.println instead of MQTT/TLS to AWS IoT Core
//
// FreeRTOS layout (matches the proposal):
//   rxTask      prio 5  raw ESP-NOW frames -> validate, ACK, de-duplicate -> sampleQ
//   senseAiTask prio 3  read PM2.5/gas, compute comfort score, drive servo -> uploadQ
//   uploadTask  prio 1  store-and-forward buffer, drains to cloudPublish()
//   simNodeTask prio 2  injects fake packets from nodes 101/102 into rawQ
//
// Libraries: "ESP32Servo". Core: Arduino-ESP32 3.x (2.x also works).

#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <ESP32Servo.h>
#include <esp_mac.h>
#include "aws_protocol.h"


// ---------------- config ----------------
// Pins: keep analog sensors on ADC1 (GPIO1-10 on the S3) so they keep working with Wi-Fi on.
#define PIN_PM_VO        5
#define PIN_PM_LED       10     // GP2Y1014 LED control (active LOW). Use 150R + 220uF per datasheet.
#define PIN_MQ135        8
#define PIN_SERVO        4

// Sensor outputs can exceed 3.3 V, so use a divider and enter its ratio (R1+R2)/R2.
#define PM_DIVIDER_RATIO 1.5f
#define MQ_DIVIDER_RATIO 1.5f
#define PM_CLEAN_AIR_V   0.6f      // Vo in clean air; calibrate on your unit
#define GAS_CLEAN_MV     800.0f    // MQ-135 AO in fresh air (after divider correction); calibrate
#define GAS_BAD_MV       2500.0f   // AO you consider "stuffy"; calibrate
#define GAS_WARMUP_MS    120000UL  // MQ-135 needs a warm-up before readings mean anything

#define NOISE_FULL_SCALE 1500.0f   // node `noise` value treated as "very loud"; calibrate

#define GAUGE_NODE_ID    1         // which node's comfort score drives the servo
#define NODE_STALE_MS    30000UL
#define AIR_PERIOD_MS    2000UL

#define BUF_CAP          64        // store-and-forward capacity (records)
#define SIM_PERIOD_MS    5000
#define SIM_CLOUD_OUTAGE 1         // 1 = pretend the cloud is down 20 s out of every 60 s
#define MAX_NODES        8

// ---------------- types ----------------
struct RxItem  { uint8_t mac[6]; uint8_t len; bool simulated; uint8_t data[32]; };
struct Record  { char topic[40]; char json[240]; };
struct AirReading { float pm25; float gasIdx; bool gasWarm; };
struct NodeState { bool used; uint8_t id; SensorPacket pkt; uint32_t lastRxMs; float score; };
struct Features { float tempC, humidity, noiseNorm, lightNorm, pm25, gasIdx; };

static_assert(sizeof(SensorPacket) <= 32, "SensorPacket must fit RxItem.data");

// ---------------- globals ----------------
static QueueHandle_t rawQ, sampleQ, uploadQ;
static Servo gauge;
static AirReading gAir = {0, 0, false};
static NodeState gNodes[MAX_NODES];

// ======================================================================
//  On-device "AI": comfort score 0..100 (100 = very comfortable)
//  This is a hand-tuned placeholder, NOT a trained model. Swap predictComfort()
//  for a TFLite-Micro model once you have feedback data; the Features struct is the input.
// ======================================================================
static float clamp01(float x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }

// 1 inside [loOk, hiOk], linearly falling to 0 at loBad / hiBad.
static float trapezoid(float x, float loBad, float loOk, float hiOk, float hiBad) {
  if (x <= loBad || x >= hiBad) return 0;
  if (x < loOk) return (x - loBad) / (loOk - loBad);
  if (x > hiOk) return (hiBad - x) / (hiBad - hiOk);
  return 1;
}
// 1 at or below `ok`, 0 at or above `bad`.
static float falling(float x, float ok, float bad) { return clamp01((bad - x) / (bad - ok)); }

static float predictComfort(const Features &f) {
  float sTemp  = trapezoid(f.tempC, 18, 23, 26, 32);
  float sHum   = trapezoid(f.humidity, 20, 40, 60, 85);
  float sNoise = falling(f.noiseNorm, 0.15f, 0.70f);
  float sLight = trapezoid(f.lightNorm, 0.05f, 0.25f, 0.80f, 1.0f);
  float sPm    = falling(f.pm25, 15, 75);        // ug/m3
  float sGas   = falling(f.gasIdx, 20, 80);

  float weighted = 0.25f * sTemp + 0.10f * sHum + 0.20f * sNoise +
                   0.10f * sLight + 0.20f * sPm + 0.15f * sGas;
  float worst = sTemp;
  float all[] = {sHum, sNoise, sLight, sPm, sGas};
  for (float v : all) if (v < worst) worst = v;
  // Blend in the worst factor so one terrible thing (e.g. stuffy air) can't be averaged away.
  return 100.0f * (0.7f * weighted + 0.3f * worst);
}

static const char *comfortLabel(float s) { return s >= 75 ? "GOOD" : (s >= 50 ? "FAIR" : "POOR"); }

// ======================================================================
//  Local air sensors
// ======================================================================
static float readPm25() {
  const int N = 20;
  float sumMv = 0;
  for (int i = 0; i < N; i++) {
    digitalWrite(PIN_PM_LED, LOW);            // LED on
    delayMicroseconds(280);
    sumMv += analogReadMilliVolts(PIN_PM_VO);
    delayMicroseconds(40);
    digitalWrite(PIN_PM_LED, HIGH);           // LED off
    delayMicroseconds(9680);
  }
  float v = (sumMv / N) / 1000.0f * PM_DIVIDER_RATIO;
  float ug = (v - PM_CLEAN_AIR_V) * 200.0f;   // datasheet: 0.5 V per 0.1 mg/m3
  return ug < 0 ? 0 : ug;
}

static float readGasIndex(bool &warm) {
  warm = millis() > GAS_WARMUP_MS;
  float sum = 0;
  for (int i = 0; i < 16; i++) sum += analogReadMilliVolts(PIN_MQ135);
  float mv = (sum / 16) * MQ_DIVIDER_RATIO;
  float idx = (mv - GAS_CLEAN_MV) / (GAS_BAD_MV - GAS_CLEAN_MV) * 100.0f;
  idx = idx < 0 ? 0 : (idx > 100 ? 100 : idx);
  return warm ? idx : 0;                      // neutral until warmed up
}

// ======================================================================
//  ESP-NOW
// ======================================================================
static void onRecv(ESPNOW_RECV_ARGS) {       // keep this tiny: runs in the Wi-Fi task
  if (len <= 0 || len > (int)sizeof(((RxItem *)0)->data)) return;
  RxItem it;
  memcpy(it.mac, ESPNOW_SRC_MAC, 6);
  it.len = (uint8_t)len;
  it.simulated = false;
  memcpy(it.data, data, len);
  xQueueSend(rawQ, &it, 0);                  // drop if full rather than block the radio
}

static void sendAck(const uint8_t *mac, uint8_t nodeId, uint8_t seq) {
  if (!esp_now_is_peer_exist(mac)) {
    esp_now_peer_info_t peer = {};
    memcpy(peer.peer_addr, mac, 6);
    peer.channel = ESPNOW_CHANNEL;
    peer.ifidx = WIFI_IF_STA;
    peer.encrypt = false;
    if (esp_now_add_peer(&peer) != ESP_OK) return;
  }
  AckPacket a;
  a.version = AWS_PROTO_VERSION;
  a.type = PKT_ACK;
  a.nodeId = nodeId;
  a.seq = seq;
  a.crc = aws_crc8((const uint8_t *)&a, sizeof(a) - 1);
  esp_now_send(mac, (const uint8_t *)&a, sizeof(a));
}

static void printMac() {
  uint8_t mac[6];
  esp_read_mac(mac, ESP_MAC_WIFI_STA);
  Serial.print("[gw] MAC (paste into node GATEWAY_MAC): ");
  for (int i = 0; i < 6; i++) {
    Serial.printf("0x%02X%s", mac[i], i < 5 ? ", " : "\n");
  }
}

// ======================================================================
//  Task: radio receive (highest priority)
// ======================================================================
static void rxTask(void *) {
  static int16_t lastSeq[256];
  for (int i = 0; i < 256; i++) lastSeq[i] = -1;

  for (;;) {
    RxItem it;
    xQueueReceive(rawQ, &it, portMAX_DELAY);

    if (it.len != sizeof(SensorPacket)) { Serial.println("[rx] bad length, dropped"); continue; }
    SensorPacket p;
    memcpy(&p, it.data, sizeof(p));
    if (p.version != AWS_PROTO_VERSION || p.type != PKT_DATA ||
        p.crc != aws_crc8((const uint8_t *)&p, sizeof(p) - 1)) {
      Serial.println("[rx] bad header/CRC, dropped");
      continue;
    }

    if (!it.simulated) sendAck(it.mac, p.nodeId, p.seq);   // ACK duplicates too: the node may have missed our first ACK

    if (p.seq == lastSeq[p.nodeId]) {
      Serial.print("[rx] duplicate node=");
      Serial.print(p.nodeId);
      Serial.print(" seq=");
      Serial.println(p.seq);
      continue;
    }
    lastSeq[p.nodeId] = p.seq;

    if (xQueueSend(sampleQ, &p, 0) != pdTRUE) Serial.println("[rx] sampleQ full, dropped");
  }
}

// ======================================================================
//  Task: sensing + AI + servo (medium priority)
// ======================================================================
static NodeState *findNode(uint8_t id, bool create) {
  for (auto &n : gNodes) if (n.used && n.id == id) return &n;
  if (!create) return nullptr;
  for (auto &n : gNodes) if (!n.used) { n = NodeState(); n.used = true; n.id = id; return &n; }
  return nullptr;
}

static void handlePacket(const SensorPacket &p) {
  NodeState *n = findNode(p.nodeId, true);
  if (!n) { Serial.println("[ai] node table full, dropped"); return; }

  Features f;
  f.tempC     = p.tempC;
  f.humidity  = p.humidity;
  f.noiseNorm = clamp01(p.noise / NOISE_FULL_SCALE);
  f.lightNorm = clamp01(p.light / 4095.0f);
  f.pm25      = gAir.pm25;       // air-quality sensors live on the gateway, shared by all nodes
  f.gasIdx    = gAir.gasIdx;
  float score = predictComfort(f);

  n->pkt = p;
  n->lastRxMs = millis();
  n->score = score;

  Record r;
  snprintf(r.topic, sizeof(r.topic), "aws/node/%u/telemetry", p.nodeId);
  snprintf(r.json, sizeof(r.json),
           "{\"node\":%u,\"seq\":%u,\"uptime_ms\":%lu,\"temp_c\":%.1f,\"humidity\":%.1f,"
           "\"light\":%u,\"noise\":%u,\"pm25\":%.1f,\"gas_idx\":%.1f,\"gas_warm\":%s,"
           "\"comfort\":%.1f,\"label\":\"%s\",\"gw_ms\":%lu}",
           p.nodeId, p.seq, (unsigned long)p.uptimeMs, p.tempC, p.humidity,
           p.light, p.noise, gAir.pm25, gAir.gasIdx, gAir.gasWarm ? "true" : "false",
           score, comfortLabel(score), (unsigned long)millis());
  if (xQueueSend(uploadQ, &r, 0) != pdTRUE) Serial.println("[ai] uploadQ full, dropped");

  Serial.print("[ai] node=");   Serial.print(p.nodeId);
  Serial.print(" seq=");        Serial.print(p.seq);
  Serial.print(" comfort=");    Serial.print(score, 1);
  Serial.print(" (");           Serial.print(comfortLabel(score));
  Serial.println(")");
}

static void updateGauge() {
  static float gaugeScore = 0;
  static bool init = false;
  static uint8_t logDiv = 0;

  NodeState *n = findNode(GAUGE_NODE_ID, false);
  if (!n || millis() - n->lastRxMs > NODE_STALE_MS) {
    if (logDiv++ % 10 == 0) Serial.println("[gauge] gauge node missing/stale, holding position");
    return;
  }
  if (!init) { gaugeScore = n->score; init = true; }
  else gaugeScore += 0.3f * (n->score - gaugeScore);       // smooth so the arrow doesn't jitter

  int angle = (int)((100.0f - gaugeScore) * 1.8f);          // 100 -> 0 deg (good), 0 -> 180 deg (bad)
  gauge.write(angle);
  if (logDiv++ % 5 == 0) {
    Serial.print("[gauge] node=");  Serial.print(GAUGE_NODE_ID);
    Serial.print(" score=");        Serial.print(gaugeScore, 1);
    Serial.print(" angle=");        Serial.println(angle);
  }
}

static void senseAiTask(void *) {
  uint32_t lastAir = 0, lastGauge = 0;
  bool first = true;
  for (;;) {
    if (first || millis() - lastAir >= AIR_PERIOD_MS) {
      gAir.pm25   = readPm25();
      gAir.gasIdx = readGasIndex(gAir.gasWarm);
      lastAir = millis();
      first = false;
      Serial.print("[air] pm25=");  Serial.print(gAir.pm25, 1);
      Serial.print(" ug/m3 gas_idx="); Serial.print(gAir.gasIdx, 1);
      Serial.println(gAir.gasWarm ? "" : " (MQ-135 warming up)");
    }
    SensorPacket p;
    if (xQueueReceive(sampleQ, &p, pdMS_TO_TICKS(250)) == pdTRUE) handlePacket(p);
    if (millis() - lastGauge >= 1000) { updateGauge(); lastGauge = millis(); }
  }
}

// ======================================================================
//  Cloud stub + store-and-forward (lowest priority)
// ======================================================================
// Replace the body with an MQTT-over-TLS publish (X.509 cert from NVS/LittleFS, not the repo).
static bool cloudPublish(const char *topic, const char *payload) {
#if SIM_CLOUD_OUTAGE
  if ((millis() / 1000) % 60 >= 40) return false;   // simulated outage
#endif
  Serial.print("[MQTT-STUB] ");
  Serial.print(topic);
  Serial.print(" ");
  Serial.println(payload);
  return true;
}

static void uploadTask(void *) {
  static Record ring[BUF_CAP];
  int head = 0, count = 0;
  uint32_t nextTry = 0;
  bool wasDown = false;

  for (;;) {
    Record r;
    if (xQueueReceive(uploadQ, &r, pdMS_TO_TICKS(500)) == pdTRUE) {
      if (count == BUF_CAP) {                       // full: drop the oldest
        head = (head + 1) % BUF_CAP;
        count--;
        Serial.println("[upload] buffer full, oldest record dropped");
      }
      ring[(head + count) % BUF_CAP] = r;
      count++;
    }

    if (count > 0 && millis() >= nextTry) {
      while (count > 0) {
        if (!cloudPublish(ring[head].topic, ring[head].json)) {
          if (!wasDown) Serial.println("[upload] cloud down, buffering");
          wasDown = true;
          nextTry = millis() + 3000;                // retry later
          break;
        }
        if (wasDown) { Serial.print("[upload] cloud back, flushing "); Serial.println(count); wasDown = false; }
        head = (head + 1) % BUF_CAP;
        count--;
      }
      if (count > 0) {
        Serial.print("[upload] buffered=");
        Serial.println(count);
      }
    }
  }
}

// ======================================================================
//  Task: simulated nodes (IDs 101, 102) - go through the same rx path as real ones
// ======================================================================
static float jitter(float amp) { return (random(-1000, 1001) / 1000.0f) * amp; }

static void simNodeTask(void *) {
  struct Sim { uint8_t id; float t, h; uint16_t light, noise; uint8_t seq; };
  Sim sims[2] = {
    {101, 24.5f, 50.0f, 2000,  60, 0},   // quiet, cool library corner
    {102, 31.0f, 78.0f,  900, 700, 0},   // hot, humid, noisy spot
  };
  for (;;) {
    for (auto &s : sims) {
      SensorPacket p;
      p.version  = AWS_PROTO_VERSION;
      p.type     = PKT_DATA;
      p.nodeId   = s.id;
      p.seq      = s.seq++;
      p.uptimeMs = millis();
      p.tempC    = s.t + jitter(0.5f);
      p.humidity = s.h + jitter(2.0f);
      p.light    = s.light + (int)jitter(150);
      p.noise    = s.noise + (int)jitter(30);
      p.crc      = aws_crc8((const uint8_t *)&p, sizeof(p) - 1);

      RxItem it = {};
      it.len = sizeof(p);
      it.simulated = true;
      memcpy(it.data, &p, sizeof(p));
      xQueueSend(rawQ, &it, 0);
      if (random(0, 10) == 0) xQueueSend(rawQ, &it, 0);   // ~10%: duplicate, exercises de-dup

      vTaskDelay(pdMS_TO_TICKS(1000));                     // stagger the two nodes
    }
    vTaskDelay(pdMS_TO_TICKS(SIM_PERIOD_MS - 2000));
  }
}

// ======================================================================
//  Arduino
// ======================================================================
void setup() {
  Serial.begin(115200);
  delay(300);

  pinMode(PIN_PM_LED, OUTPUT);
  digitalWrite(PIN_PM_LED, HIGH);
  analogReadResolution(12);

  gauge.setPeriodHertz(50);
  gauge.attach(PIN_SERVO, 500, 2400);
  gauge.write(90);

  // Queues first: the ESP-NOW callback uses rawQ as soon as it is registered.
  rawQ    = xQueueCreate(16, sizeof(RxItem));
  sampleQ = xQueueCreate(16, sizeof(SensorPacket));
  uploadQ = xQueueCreate(16, sizeof(Record));
  if (!rawQ || !sampleQ || !uploadQ) { Serial.println("[gw] queue alloc failed"); while (true) delay(1000); }

  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  esp_wifi_set_channel(ESPNOW_CHANNEL, WIFI_SECOND_CHAN_NONE);
  Serial.print("[gw] MAC (paste into node GATEWAY_MAC): ");
  Serial.println(WiFi.macAddress());

  if (esp_now_init() != ESP_OK) { Serial.println("[gw] ESP-NOW init failed"); while (true) delay(1000); }
  esp_now_register_recv_cb(onRecv);

  xTaskCreate(rxTask,      "rx",     4096, nullptr, 5, nullptr);
  xTaskCreate(senseAiTask, "senseAI", 6144, nullptr, 3, nullptr);
  xTaskCreate(uploadTask,  "upload", 6144, nullptr, 1, nullptr);
  xTaskCreate(simNodeTask, "sim",    4096, nullptr, 2, nullptr);
  Serial.println("[gw] started");
}

void loop() {
  vTaskDelay(pdMS_TO_TICKS(1000));   // everything runs in tasks
}
