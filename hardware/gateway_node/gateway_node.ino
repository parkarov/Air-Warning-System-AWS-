#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <ESP32Servo.h>
#include <esp_mac.h>
#include <sys/time.h>
#include <stdarg.h>
#include <time.h>
#include <WiFiClientSecure.h>
#include <MQTTClient.h>
#include <HTTPUpdate.h>
#include <esp_ota_ops.h>
#include <esp_flash.h>
#include <ArduinoJson.h>
#include "secret.h"

#include "aws_protocol.h"
#include "comfort_model.h"
#include "sim_nodes.h"


#define PIN_PM_VO        5
#define PIN_PM_LED       10
#define PIN_MQ135        8
#define PIN_SERVO        4

#define PM_DIVIDER_RATIO 1.5f
#define MQ_DIVIDER_RATIO 1.5f
#define PM_CLEAN_AIR_V   0.4f
#define GAS_CLEAN_MV     800.0f
#define GAS_BAD_MV       2500.0f
#define GAS_WARMUP_MS    120000UL

#define NOISE_FULL_SCALE 1500.0f

#define GAUGE_NODE_ID    1
#define NODE_STALE_MS    150000UL

// Gauge needle: one fixed angle per comfort label of node GAUGE_NODE_ID.
#define GAUGE_ANGLE_POOR       30
#define GAUGE_ANGLE_FAIR       100
#define GAUGE_ANGLE_GOOD       160
#define GAUGE_ANGLE_START      90      // before the first label arrives (or while the gas sensor warms up)
#define SERVO_MIN_US           500
#define SERVO_MAX_US           2400
#define SERVO_STEP_DEG         2       // move in small steps so the SG90 does not slam
#define SERVO_STEP_MS          20
#define SERVO_SETTLE_MS        500     // keep the PWM on this long after the last step, then let go
#define SERVO_MOVE_TIMEOUT_MS  3000UL  // a move still running after this is abandoned and the PWM cut
#define AIR_PERIOD_MS    10000UL

#define BUF_CAP          64
#define MAX_NODES        8

#define AWS_IOT_PUBLISH_TOPIC "esp32/pub"
#define WIFI_TIMEOUT_MS       20000UL
#define NTP_TIMEOUT_MS        10000UL
#define SERIAL_ECHO           1

#define LOG_ENABLED      0
#define PUBLISH_MIN_INTERVAL_MS 55000UL   // at most one cloud record per node this often (real and simulated nodes)

// Simulated nodes (sim_nodes.h): node-2 and node-3 run inside this gateway and look like two
// more sensor_node.ino boards. If a real node shows up with one of their ids, that one stops.
#define SIM_ENABLED        1   // 0 = real ESP-NOW nodes only
#define SIM_MARK_SIMULATED 1   // 1 = publish "simulated":true for them; 0 = same as a real node

// Change this in every build you send over the air. It must differ from the "version" in the job document.
#define FW_VERSION       "1.0.0"

// The flag printed in every record as "ota_updated". You set it by hand before building:
//   0 -> false : the build you flash with the USB cable
//   1 -> true  : the build you upload to S3 and send over the air
#define OTA_UPDATED      0

struct RxItem  { uint8_t mac[6]; uint8_t len; bool simulated; uint8_t data[32]; };
struct Record  { char topic[40]; char json[352]; };
struct AirReading { float pm25; float gasIdx; bool gasWarm; };
struct NodeState { bool used; uint8_t id; SensorPacket pkt; uint32_t lastRxMs; float score; int8_t comfortIdx; uint32_t lastPubMs; bool everPub; };
struct Features { float tempC, humidity, noise, light, pm25, gasIdx; };

static_assert(sizeof(SensorPacket) <= 32, "SensorPacket must fit RxItem.data");
// The longest normal move (POOR <-> GOOD) must finish well inside the timeout, or every full swing would be cut off.
static_assert(((GAUGE_ANGLE_GOOD - GAUGE_ANGLE_POOR + SERVO_STEP_DEG - 1) / SERVO_STEP_DEG) * SERVO_STEP_MS * 2
              <= SERVO_MOVE_TIMEOUT_MS, "SERVO_MOVE_TIMEOUT_MS is too short for a POOR<->GOOD move");

static QueueHandle_t rawQ, sampleQ, uploadQ;
static Servo gauge;
static AirReading gAir = {0, 0, false};
static NodeState gNodes[MAX_NODES];
static SemaphoreHandle_t gSerialMux;
static WiFiClientSecure gNet;
static MQTTClient gMqtt(4096);           // big enough for an IoT Jobs message (the signed download link is >1000 bytes)
static String gJobsPrefix;
static String gJobPayload;
static volatile bool gJobPending = false;
static const bool gOtaUpdated = (OTA_UPDATED != 0);
static int gOtaPct = -10;                // last OTA progress step printed
static volatile int gGaugeTarget = -1;   // degrees wanted by senseAiTask, -1 = hold; gaugeTask moves the servo

static void logf(const char *fmt, ...) {
#if LOG_ENABLED
  char buf[160];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(buf, sizeof(buf), fmt, ap);
  va_end(ap);
  if (gSerialMux) xSemaphoreTake(gSerialMux, portMAX_DELAY);
  Serial.print("# ");
  Serial.println(buf);
  if (gSerialMux) xSemaphoreGive(gSerialMux);
#else
  (void)fmt;
#endif
}

static void warnf(const char *fmt, ...) {
  char buf[160];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(buf, sizeof(buf), fmt, ap);
  va_end(ap);
  if (gSerialMux) xSemaphoreTake(gSerialMux, portMAX_DELAY);
  Serial.print("# WARNING: ");
  Serial.println(buf);
  if (gSerialMux) xSemaphoreGive(gSerialMux);
}

static void notef(const char *fmt, ...) {
  char buf[160];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(buf, sizeof(buf), fmt, ap);
  va_end(ap);
  if (gSerialMux) xSemaphoreTake(gSerialMux, portMAX_DELAY);
  Serial.print("# ");
  Serial.println(buf);
  if (gSerialMux) xSemaphoreGive(gSerialMux);
}

static void emitRecord(const char *json) {
  if (gSerialMux) xSemaphoreTake(gSerialMux, portMAX_DELAY);
  Serial.println(json);
  if (gSerialMux) xSemaphoreGive(gSerialMux);
}

// ---------------- flash read diagnostics ----------------
// Code runs from flash through the cache. The OTA updater and esp_image_verify read flash through
// a separate path (the esp_flash API). These helpers show whether that second path returns the right bytes.

static const char *cacheModeName(FlashMode_t m) {
  switch (m) {
    case FM_QIO:  return "QIO";
    case FM_QOUT: return "QOUT";
    case FM_DIO:  return "DIO";
    case FM_DOUT: return "DOUT";
    default:      return "other";
  }
}

static const char *apiModeName(esp_flash_io_mode_t m) {
  switch (m) {
    case SPI_FLASH_SLOWRD: return "SLOW";
    case SPI_FLASH_FASTRD: return "FAST";
    case SPI_FLASH_DOUT:   return "DOUT";
    case SPI_FLASH_DIO:    return "DIO";
    case SPI_FLASH_QOUT:   return "QOUT";
    case SPI_FLASH_QIO:    return "QIO";
    default:               return "other";
  }
}

static void printFlashInfo() {
  notef("chip %s rev %d | core %d.%d.%d | PSRAM %u KB", ESP.getChipModel(), (int)ESP.getChipRevision(),
        ESP_ARDUINO_VERSION_MAJOR, ESP_ARDUINO_VERSION_MINOR, ESP_ARDUINO_VERSION_PATCH,
        (unsigned)(ESP.getPsramSize() / 1024));
  notef("flash %u MB @ %u MHz | cache read mode %s | esp_flash API read mode %s",
        (unsigned)(ESP.getFlashChipSize() >> 20), (unsigned)(ESP.getFlashChipSpeed() / 1000000),
        cacheModeName(ESP.getFlashChipMode()),
        esp_flash_default_chip ? apiModeName(esp_flash_default_chip->read_mode) : "none");
}

// The chip booted from the running slot, so its first byte must read back as E9.
// BAD means the esp_flash API returns wrong data, and Update.end() will fail with "Flash Read Failed".
static void flashSelfCheck(const char *when) {
  const esp_partition_t *run = esp_ota_get_running_partition();
  uint8_t b[4] = {0};
  esp_err_t e = run ? esp_partition_read(run, 0, b, sizeof(b)) : ESP_FAIL;
  notef("flash check [%s]: %02X %02X %02X %02X -> %s (%s)", when, b[0], b[1], b[2], b[3],
        (e == ESP_OK && b[0] == 0xE9) ? "OK" : "BAD", esp_err_to_name(e));
}

static int64_t timestampMs(bool &synced) {
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  synced = tv.tv_sec > 1700000000L;
  if (!synced) return (int64_t)millis();
  return (int64_t)tv.tv_sec * 1000 + tv.tv_usec / 1000;
}

// คืน comfort_index: 2=GOOD, 1=FAIR, 0=POOR, -1=gas ยังไม่ warm
static int predictComfort(const Features &f, bool gasWarm, float &score) {
  if (!gasWarm) { score = -1.0f; return -1; }
  float x[CM_N_FEATURES] = {f.gasIdx, f.humidity, f.light, f.noise, f.pm25, f.tempC};
  float p[3];
  comfortModelProba(x, p);
  int best = 0;
  if (p[1] > p[best]) best = 1;
  if (p[2] > p[best]) best = 2;
  score = 100.0f * (0.5f * p[1] + p[2]);   // 0-100 ไว้ให้เข็ม gauge
  return best;
}

static const char *comfortLabel(int idx) {
  return idx == 2 ? "GOOD" : (idx == 1 ? "FAIR" : (idx == 0 ? "POOR" : "False"));
}

static float readPm25() {
  const int N = 20;
  float sumMv = 0;
  for (int i = 0; i < N; i++) {
    digitalWrite(PIN_PM_LED, LOW);
    delayMicroseconds(280);
    sumMv += analogReadMilliVolts(PIN_PM_VO);
    delayMicroseconds(40);
    digitalWrite(PIN_PM_LED, HIGH);
    delayMicroseconds(9680);
  }
  float v = (sumMv / N) / 1000.0f * PM_DIVIDER_RATIO;
  float ug = (v - PM_CLEAN_AIR_V) * 200.0f;
  return ug < 0 ? 0 : ug;
}

static float readGasIndex(bool &warm) {
  warm = millis() > GAS_WARMUP_MS;
  float sum = 0;
  for (int i = 0; i < 16; i++) sum += analogReadMilliVolts(PIN_MQ135);
  float mv = (sum / 16) * MQ_DIVIDER_RATIO;
  float idx = (mv - GAS_CLEAN_MV) / (GAS_BAD_MV - GAS_CLEAN_MV) * 100.0f;
  idx = idx < 0 ? 0 : (idx > 100 ? 100 : idx);
  return warm ? idx : 0;
}

static void onRecv(ESPNOW_RECV_ARGS) {
  if (len <= 0 || len > (int)sizeof(((RxItem *)0)->data)) return;
  RxItem it;
  memcpy(it.mac, ESPNOW_SRC_MAC, 6);
  it.len = (uint8_t)len;
  it.simulated = false;
  memcpy(it.data, data, len);
  xQueueSend(rawQ, &it, 0);
}

static void sendAck(const uint8_t *mac, uint8_t nodeId, uint8_t seq) {
  if (!esp_now_is_peer_exist(mac)) {
    esp_now_peer_info_t peer = {};
    memcpy(peer.peer_addr, mac, 6);
    peer.channel = 0;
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
  logf("gw MAC (paste into node GATEWAY_MAC): 0x%02X, 0x%02X, 0x%02X, 0x%02X, 0x%02X, 0x%02X",
       mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

static void rxTask(void *) {
  static int16_t lastSeq[256];
  for (int i = 0; i < 256; i++) lastSeq[i] = -1;

  for (;;) {
    RxItem it;
    xQueueReceive(rawQ, &it, portMAX_DELAY);

    if (it.len != sizeof(SensorPacket)) { logf("rx bad length, dropped"); continue; }
    SensorPacket p;
    memcpy(&p, it.data, sizeof(p));
    if (p.version != AWS_PROTO_VERSION || p.type != PKT_DATA ||
        p.crc != aws_crc8((const uint8_t *)&p, sizeof(p) - 1)) {
      logf("rx bad header/CRC, dropped");
      continue;
    }

    if (!it.simulated) {
      sendAck(it.mac, p.nodeId, p.seq);
      if (SIM_ENABLED && simNodesYield(p.nodeId))
        warnf("real node %u is online, its simulated stand-in has stopped", p.nodeId);
    }

    if (p.seq == lastSeq[p.nodeId]) {
      logf("rx duplicate node=%u seq=%u", p.nodeId, p.seq);
      continue;
    }
    lastSeq[p.nodeId] = p.seq;

    if (xQueueSend(sampleQ, &p, 0) != pdTRUE) logf("rx sampleQ full, dropped");
  }
}

static NodeState *findNode(uint8_t id, bool create) {
  for (auto &n : gNodes) if (n.used && n.id == id) return &n;
  if (!create) return nullptr;
  for (auto &n : gNodes) if (!n.used) { n = NodeState(); n.used = true; n.id = id; return &n; }
  return nullptr;
}

static void handlePacket(const SensorPacket &p) {
  NodeState *n = findNode(p.nodeId, true);
  if (!n) { logf("ai node table full, dropped"); return; }

  Features f;
  f.tempC     = p.tempC;
  f.humidity  = p.humidity;
  f.noise     = p.noise;
  f.light     = p.light;
  f.pm25      = gAir.pm25;
  f.gasIdx    = gAir.gasIdx;
  float score;
  int idx = predictComfort(f, gAir.gasWarm, score);

  n->pkt = p;
  n->lastRxMs = millis();
  n->score = score;
  n->comfortIdx = (int8_t)idx;

  bool synced;
  int64_t ts = timestampMs(synced);

  if (n->everPub && millis() - n->lastPubMs < PUBLISH_MIN_INTERVAL_MS) return;

  Record r;
  snprintf(r.topic, sizeof(r.topic), "%s", AWS_IOT_PUBLISH_TOPIC);
  int len = snprintf(r.json, sizeof(r.json),
           "{\"device_id\":\"node-%u\",\"ts\":%lld,\"ts_synced\":%s,\"seq\":%u,\"uptime_ms\":%lu,"
           "\"temp_c\":%.1f,\"humidity\":%.1f,\"light\":%u,\"noise\":%u,"
           "\"pm25\":%.1f,\"gas_idx\":%.1f,\"gas_warm\":%s,"
           "\"comfort\":%.1f,\"comfort_index\":%d,\"label\":\"%s\",\"gw_ms\":%lu,\"simulated\":%s,\"ota_updated\":%s}",
           p.nodeId, (long long)ts, synced ? "true" : "false", p.seq, (unsigned long)p.uptimeMs,
           p.tempC, p.humidity, p.light, p.noise,
           gAir.pm25, gAir.gasIdx, gAir.gasWarm ? "true" : "false",
           score, idx, comfortLabel(idx), (unsigned long)millis(),
           (SIM_ENABLED && SIM_MARK_SIMULATED && simNodesIsActive(p.nodeId)) ? "true" : "false",
           gOtaUpdated ? "true" : "false");
  if (len < 0 || len >= (int)sizeof(r.json)) {
    logf("ai record too long, dropped node=%u seq=%u", p.nodeId, p.seq);
    return;
  }
  if (xQueueSend(uploadQ, &r, 0) != pdTRUE) { logf("ai uploadQ full, dropped"); return; }
  n->lastPubMs = millis();
  n->everPub = true;
}

static int gaugeAngleFor(int comfortIdx) {
  switch (comfortIdx) {
    case 2:  return GAUGE_ANGLE_GOOD;
    case 1:  return GAUGE_ANGLE_FAIR;
    case 0:  return GAUGE_ANGLE_POOR;
    default: return -1;                  // -1 = gas not warm yet, no label
  }
}

// Runs in senseAiTask (the owner of gNodes): picks the needle angle from node GAUGE_NODE_ID's label.
// It only sets gGaugeTarget; gaugeTask does the actual movement.
static void updateGauge() {
  static uint8_t logDiv = 0;

  NodeState *n = findNode(GAUGE_NODE_ID, false);
  if (!n || millis() - n->lastRxMs > NODE_STALE_MS) {
    if (logDiv++ % 10 == 0) logf("gauge node missing/stale, holding position");
    return;
  }
  int angle = gaugeAngleFor(n->comfortIdx);
  if (angle < 0) {
    if (logDiv++ % 10 == 0) logf("gauge gas not warm, holding position");
    return;
  }
  if (angle != gGaugeTarget)
    notef("gauge node=%u label %s -> %d deg", GAUGE_NODE_ID, comfortLabel(n->comfortIdx), angle);
  gGaugeTarget = angle;
}

static void gaugeAttach() {
  if (gauge.attached()) return;
  gauge.setPeriodHertz(50);
  gauge.attach(PIN_SERVO, SERVO_MIN_US, SERVO_MAX_US);
}

// Moves the needle toward gGaugeTarget in SERVO_STEP_DEG steps.
// The SG90 cannot report where it is, so "taking too long" is judged by time:
//  - after reaching the target, the PWM stays on for SERVO_SETTLE_MS and is then cut, so a blocked
//    or jittering servo stops pushing and buzzing;
//  - if a move is still running after SERVO_MOVE_TIMEOUT_MS, it is abandoned and the PWM cut.
//    It is not retried; the servo moves again only when the label changes.
static void gaugeTask(void *) {
  enum { G_IDLE, G_MOVING, G_SETTLING } st = G_SETTLING;   // setup() attached it and wrote GAUGE_ANGLE_START
  int current = GAUGE_ANGLE_START;   // last angle sent to the servo
  int target  = GAUGE_ANGLE_START;   // angle of the current (or last) move
  uint32_t t0 = millis();            // start of the move, or of the settle

  for (;;) {
    int want = gGaugeTarget;
    if (want >= 0 && want != target) {                 // new label: start a move from where we left off
      target = want;
      gaugeAttach();
      gauge.write(current);
      st = G_MOVING;
      t0 = millis();
    }

    if (st == G_MOVING) {
      if (millis() - t0 > SERVO_MOVE_TIMEOUT_MS) {
        gauge.detach();
        st = G_IDLE;
        warnf("gauge move to %d deg took longer than %lu ms, servo stopped at %d deg", target,
              (unsigned long)SERVO_MOVE_TIMEOUT_MS, current);
      } else {
        int d = target - current;
        current += (abs(d) <= SERVO_STEP_DEG) ? d : (d > 0 ? SERVO_STEP_DEG : -SERVO_STEP_DEG);
        gauge.write(current);
        if (current == target) { st = G_SETTLING; t0 = millis(); }
      }
    } else if (st == G_SETTLING && millis() - t0 >= SERVO_SETTLE_MS) {
      gauge.detach();
      st = G_IDLE;
    }

    vTaskDelay(pdMS_TO_TICKS(SERVO_STEP_MS));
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
      logf("air pm25=%.1f ug/m3 gas_idx=%.1f%s", gAir.pm25, gAir.gasIdx,
           gAir.gasWarm ? "" : " (MQ-135 warming up)");
    }
    SensorPacket p;
    if (xQueueReceive(sampleQ, &p, pdMS_TO_TICKS(250)) == pdTRUE) handlePacket(p);
    if (millis() - lastGauge >= 1000) { updateGauge(); lastGauge = millis(); }
  }
}

// ---------------- OTA via AWS IoT Jobs ----------------

// Connect and subscribe. setOptions(..., cleanSession=true, ...) means every new connection
// starts with NO subscriptions, so any reconnect has to subscribe again.
// askForNextJob=false right after an OTA attempt, so the job we just ran is not fetched again.
static bool mqttConnect(bool askForNextJob) {
  if (!gMqtt.connect(THINGNAME)) {
    logf("cloud MQTT connect failed (err %d)", (int)gMqtt.lastError());
    return false;
  }
  gMqtt.subscribe("esp32/sub");
  gMqtt.subscribe(gJobsPrefix + "notify-next");
  gMqtt.subscribe(gJobsPrefix + "$next/get/accepted");
  if (askForNextJob) gMqtt.publish(gJobsPrefix + "$next/get", String("{}"));
  return true;
}

static void jobUpdate(const String &id, const char *status, const String &msg = "") {
  String body = String("{\"status\":\"") + status + "\",\"statusDetails\":{\"msg\":\"" + msg + "\"}}";
  gMqtt.publish(gJobsPrefix + id + "/update", body);
}

static void handleJob() {
#if ARDUINOJSON_VERSION_MAJOR >= 7
  JsonDocument doc;
#else
  DynamicJsonDocument doc(4096);
#endif
  DeserializationError jerr = deserializeJson(doc, gJobPayload);
  gJobPayload = "";
  if (jerr) return;
  JsonObject ex = doc["execution"];
  if (ex.isNull()) return;

  String id = ex["jobId"] | "";
  JsonObject d = ex["jobDocument"];
  if (id == "") return;
  if (String(d["operation"] | "") != "ota") { jobUpdate(id, "REJECTED", "unknown operation"); return; }

  String ver = d["version"] | "";
  String url = d["url"] | "";
  if (ver == "" || !url.startsWith("https://")) { jobUpdate(id, "FAILED", "bad job document"); return; }
  if (ver == FW_VERSION) { jobUpdate(id, "SUCCEEDED", "already running " + ver); return; }

  const esp_partition_t *run = esp_ota_get_running_partition();
  const esp_partition_t *nxt = esp_ota_get_next_update_partition(nullptr);
  if (!nxt || (run && nxt->address == run->address)) {
    notef("OTA refused: no second app slot. Pick a Partition Scheme with OTA and flash by USB.");
    jobUpdate(id, "FAILED", "no second OTA partition");
    return;
  }

  flashSelfCheck("before OTA");

  jobUpdate(id, "IN_PROGRESS");
  gMqtt.loop();
  // Close the MQTT TLS session during the download. Two TLS sessions at once left only ~12 KB of heap.
  // mqttConnect() below reconnects and resubscribes afterwards.
  gMqtt.disconnect();
  notef("OTA start: %s -> %s | target %s @0x%x | free heap %u", FW_VERSION, ver.c_str(),
        nxt->label, (unsigned)nxt->address, (unsigned)ESP.getFreeHeap());

  WiFiClientSecure c;
  c.setCACert(AWS_CERT_CA);                       // S3 chains to Amazon Root CA 1, the same root as AWS IoT
  httpUpdate.rebootOnUpdate(false);
  gOtaPct = -10;
  httpUpdate.onProgress([](int cur, int total) {
    int pct = total > 0 ? (int)(100LL * cur / total) : 0;
    if (pct >= gOtaPct + 10) { gOtaPct = pct; notef("OTA %d%% (%d / %d bytes)", pct, cur, total); }
  });
  t_httpUpdate_return r = httpUpdate.update(c, url);

  // Reconnect AND resubscribe, otherwise the gateway never hears about later jobs.
  if (!gMqtt.connected()) mqttConnect(false);
  if (r == HTTP_UPDATE_OK) {
    jobUpdate(id, "SUCCEEDED", ver);
    gMqtt.loop();
    delay(500);
    notef("OTA done, restarting into %s", ver.c_str());
    ESP.restart();
  } else {
    int code = httpUpdate.getLastError();
    String err = httpUpdate.getLastErrorString();
    err.replace("\"", "'");
    notef("OTA failed (code %d): %s | free heap %u", code, err.c_str(), (unsigned)ESP.getFreeHeap());
    jobUpdate(id, "FAILED", err);
  }
}

static void onMqttMessage(String &topic, String &payload) {
  if (topic.endsWith("notify-next") || topic.endsWith("$next/get/accepted")) {
    gJobPayload = payload;
    gJobPending = true;
    return;
  }
  logf("incoming: %s - %s", topic.c_str(), payload.c_str());
}

static bool cloudEnsureConnected() {
  static uint32_t nextAttempt = 0;
  if (WiFi.status() == WL_CONNECTED && gMqtt.connected()) return true;
  if (millis() < nextAttempt) return false;
  nextAttempt = millis() + 5000;

  if (WiFi.status() != WL_CONNECTED) {
    logf("cloud Wi-Fi down, reconnecting");
    WiFi.reconnect();
    return false;
  }
  logf("cloud connecting to AWS IoT");
  if (!mqttConnect(true)) return false;
  logf("cloud AWS IoT connected");
  return true;
}

static bool cloudPublish(const char *topic, const char *payload) {
  if (!cloudEnsureConnected()) return false;
  if (!gMqtt.publish(topic, payload)) {
    logf("cloud publish failed (err %d)", (int)gMqtt.lastError());
    return false;
  }
#if SERIAL_ECHO
  emitRecord(payload);
#endif
  return true;
}

static void uploadTask(void *) {
  static Record ring[BUF_CAP];
  int head = 0, count = 0;
  uint32_t nextTry = 0;
  bool wasDown = false;

  for (;;) {
    Record r;
    if (gMqtt.connected()) gMqtt.loop();
    if (gJobPending) { gJobPending = false; handleJob(); }
    if (xQueueReceive(uploadQ, &r, pdMS_TO_TICKS(500)) == pdTRUE) {
      if (count == BUF_CAP) {
        head = (head + 1) % BUF_CAP;
        count--;
        logf("upload buffer full, oldest record dropped");
      }
      ring[(head + count) % BUF_CAP] = r;
      count++;
    }

    if (count == 0) cloudEnsureConnected();
    if (count > 0 && millis() >= nextTry) {
      while (count > 0) {
        if (!cloudPublish(ring[head].topic, ring[head].json)) {
          if (!wasDown) logf("upload cloud down, buffering");
          wasDown = true;
          nextTry = millis() + 3000;
          break;
        }
        if (wasDown) { logf("upload cloud back, flushing %d", count); wasDown = false; }
        head = (head + 1) % BUF_CAP;
        count--;
      }
      if (count > 0) logf("upload buffered=%d", count);
    }
  }
}

#if SIM_ENABLED
// Packets from the simulated nodes enter rawQ exactly like ESP-NOW packets (no MAC, so no ACK).
static void simEmit(const SensorPacket &p) {
  RxItem it = {};
  it.len = sizeof(p);
  it.simulated = true;
  memcpy(it.data, &p, sizeof(p));
  if (xQueueSend(rawQ, &it, 0) != pdTRUE) logf("sim rawQ full, dropped node=%u seq=%u", p.nodeId, p.seq);
}

static void simNodeTask(void *) {
  simNodesInit(millis());
  for (;;) {
    bool synced;
    int64_t ts = timestampMs(synced);
    simNodesPoll(millis(), synced ? ts : 0, simEmit);
    vTaskDelay(pdMS_TO_TICKS(20));
  }
}
#endif

void setup() {
  Serial.begin(115200);
  delay(300);
  gSerialMux = xSemaphoreCreateMutex();
  {
    const esp_partition_t *run = esp_ota_get_running_partition();
    const esp_partition_t *nxt = esp_ota_get_next_update_partition(nullptr);
    notef("fw %s | running slot %s @0x%x (%u KB) | OTA target %s @0x%x (%u KB)", FW_VERSION,
          run ? run->label : "?", run ? (unsigned)run->address : 0, run ? (unsigned)(run->size / 1024) : 0,
          nxt ? nxt->label : "NONE", nxt ? (unsigned)nxt->address : 0, nxt ? (unsigned)(nxt->size / 1024) : 0);
  }
  printFlashInfo();
  flashSelfCheck("boot");

  pinMode(PIN_PM_LED, OUTPUT);
  digitalWrite(PIN_PM_LED, HIGH);
  analogReadResolution(12);
  analogReadMilliVolts(PIN_PM_VO);
  analogReadMilliVolts(PIN_MQ135);

  gaugeAttach();
  gauge.write(GAUGE_ANGLE_START);    // gaugeTask lets go of it after SERVO_SETTLE_MS
  flashSelfCheck("after pins/ADC/servo");

  rawQ    = xQueueCreate(16, sizeof(RxItem));
  sampleQ = xQueueCreate(16, sizeof(SensorPacket));
  uploadQ = xQueueCreate(16, sizeof(Record));
  if (!rawQ || !sampleQ || !uploadQ) { logf("gw queue alloc failed"); while (true) delay(1000); }

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < WIFI_TIMEOUT_MS) delay(250);

  if (WiFi.status() == WL_CONNECTED) {
    configTime(0, 0, "pool.ntp.org", "time.google.com");
    t0 = millis();
    while (time(nullptr) < 1700000000L && millis() - t0 < NTP_TIMEOUT_MS) delay(250);
    if (time(nullptr) < 1700000000L) warnf("NTP time not set, ts will be uptime and TLS may fail");

    if (WiFi.channel() != ESPNOW_CHANNEL)
      warnf("router is on Wi-Fi channel %d but ESPNOW_CHANNEL is %d: set ESPNOW_CHANNEL to %d in aws_protocol.h on the gateway AND every node",
            WiFi.channel(), ESPNOW_CHANNEL, WiFi.channel());
  } else {
    warnf("Wi-Fi not connected (check WIFI_SSID/WIFI_PASSWORD, 2.4 GHz only). Records will buffer; retrying in background.");
    esp_wifi_set_channel(ESPNOW_CHANNEL, WIFI_SECOND_CHAN_NONE);
  }
  logf("gw MAC (paste into node GATEWAY_MAC): %s", WiFi.macAddress().c_str());
  flashSelfCheck("after Wi-Fi");

  gNet.setCACert(AWS_CERT_CA);
  gNet.setCertificate(AWS_CERT_CRT);
  gNet.setPrivateKey(AWS_CERT_PRIVATE);
  gMqtt.begin(AWS_IOT_ENDPOINT, 8883, gNet);
  gMqtt.setOptions(60, true, 5000);
  gMqtt.onMessage(onMqttMessage);
  gJobsPrefix = String("$aws/things/") + THINGNAME + "/jobs/";

  if (esp_now_init() != ESP_OK) { logf("gw ESP-NOW init failed"); while (true) delay(1000); }
  esp_now_register_recv_cb(onRecv);
  flashSelfCheck("after ESP-NOW");

  xTaskCreate(rxTask,      "rx",     4096, nullptr, 5, nullptr);
  xTaskCreate(senseAiTask, "senseAI", 6144, nullptr, 3, nullptr);
  xTaskCreate(gaugeTask,   "gauge",  4096, nullptr, 4, nullptr);    // above senseAI, whose PM read busy-waits ~200 ms
  xTaskCreate(uploadTask,  "upload", 16384, nullptr, 1, nullptr);   // TLS + OTA download need a big stack
#if SIM_ENABLED
  xTaskCreate(simNodeTask, "sim",    4096, nullptr, 2, nullptr);
#endif
  logf("gw started");
}

void loop() {
  vTaskDelay(pdMS_TO_TICKS(1000));
}