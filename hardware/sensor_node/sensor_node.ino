// AWS - Sensor Node (ESP32, Room 2)
// Sensors: DHT11 (temp/humidity), LDR module (light), KY-037 (noise)
// Link:    ESP-NOW to the gateway, with application-level ACK + retry.
//
// Libraries: "DHT sensor library" (Adafruit) + "Adafruit Unified Sensor"
// Core:      Arduino-ESP32 3.x (2.x also works via the macro in aws_protocol.h)

#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <DHT.h>
#include "aws_protocol.h"
#include "gateway_config.h"

// ---------------- config ----------------
#define NODE_ID          1

#define PIN_DHT          4
#define PIN_LDR          33    // ADC1, input only
#define PIN_NOISE        32    // ADC1, input only
#define LDR_BRIGHT_IS_LOW 0    // most LDR modules read LOWER when bright; flip if yours doesn't

#define SEND_PERIOD_MS   5000
#define NOISE_WINDOW_MS  50
#define MAX_RETRIES      4
#define ACK_TIMEOUT_MS   120

// ---------------- state ----------------
DHT dht(PIN_DHT, DHT11);
static volatile int16_t gAckedSeq = -1;   // written by the receive callback
static uint8_t gSeq = 0;
static float gLastT = NAN, gLastH = NAN;

// ---------------- ESP-NOW ----------------
static void onRecv(ESPNOW_RECV_ARGS) {
  if (len != (int)sizeof(AckPacket)) return;
  AckPacket a;
  memcpy(&a, data, sizeof(a));
  if (a.version != AWS_PROTO_VERSION || a.type != PKT_ACK || a.nodeId != NODE_ID) return;
  if (a.crc != aws_crc8((const uint8_t *)&a, sizeof(a) - 1)) return;
  gAckedSeq = a.seq;
}

static bool espnowBegin() {
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  esp_wifi_set_channel(ESPNOW_CHANNEL, WIFI_SECOND_CHAN_NONE);
  if (esp_now_init() != ESP_OK) return false;
  esp_now_register_recv_cb(onRecv);

  esp_now_peer_info_t peer = {};
  memcpy(peer.peer_addr, GATEWAY_MAC, 6);
  peer.channel = ESPNOW_CHANNEL;
  peer.ifidx = WIFI_IF_STA;
  peer.encrypt = false;   // optional: set a PMK/LMK for encrypted ESP-NOW
  return esp_now_add_peer(&peer) == ESP_OK;
}

// ---------------- sensing ----------------
static uint16_t readLightBrightness() {
  uint32_t sum = 0;
  for (int i = 0; i < 8; i++) sum += analogRead(PIN_LDR);
  uint16_t raw = sum / 8;
  return LDR_BRIGHT_IS_LOW ? (4095 - raw) : raw;
}

// Peak-to-peak swing over a short window: a cheap loudness proxy for the KY-037.
static uint16_t readNoiseP2P() {
  uint16_t mn = 4095, mx = 0;
  uint32_t t0 = millis();
  while (millis() - t0 < NOISE_WINDOW_MS) {
    uint16_t v = analogRead(PIN_NOISE);
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  return mx - mn;
}

// ---------------- reliable send ----------------
static bool sendWithRetry(SensorPacket &p) {
  for (int attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    gAckedSeq = -1;
    esp_err_t r = esp_now_send(GATEWAY_MAC, (const uint8_t *)&p, sizeof(p));
    if (r != ESP_OK) {
      Serial.print("[node] esp_now_send error ");
      Serial.println((int)r);
    } else {
      uint32_t t0 = millis();
      while (millis() - t0 < ACK_TIMEOUT_MS) {
        if (gAckedSeq == p.seq) return true;
        delay(2);
      }
    }
    Serial.print("[node] seq ");
    Serial.print(p.seq);
    Serial.print(" no ACK, attempt ");
    Serial.println(attempt);
    delay(20 * attempt + random(0, 30));   // backoff + jitter
  }
  return false;
}

static void sampleAndSend() {
  float h = dht.readHumidity();
  float t = dht.readTemperature();
  if (isnan(h) || isnan(t)) {
    Serial.println("[node] DHT read failed, reusing last good value");
    h = gLastH;
    t = gLastT;
  } else {
    gLastH = h;
    gLastT = t;
  }
  if (isnan(t) || isnan(h)) return;   // never had a good reading yet

  SensorPacket p;
  p.version  = AWS_PROTO_VERSION;
  p.type     = PKT_DATA;
  p.nodeId   = NODE_ID;
  p.seq      = gSeq++;
  p.uptimeMs = millis();
  p.tempC    = t;
  p.humidity = h;
  p.light    = readLightBrightness();
  p.noise    = readNoiseP2P();
  p.crc      = aws_crc8((const uint8_t *)&p, sizeof(p) - 1);

  Serial.print("[node] seq=");   Serial.print(p.seq);
  Serial.print(" temp=");        Serial.print(p.tempC, 1);
  Serial.print(" hum=");         Serial.print(p.humidity, 1);
  Serial.print(" light=");       Serial.print(p.light);
  Serial.print(" noise=");       Serial.println(p.noise);

  if (sendWithRetry(p)) {
    Serial.println("[node] delivered (ACK ok)");
  } else {
    Serial.print("[node] seq ");
    Serial.print(p.seq);
    Serial.println(" DROPPED after retries");
  }
}

// ---------------- Arduino ----------------
void setup() {
  Serial.begin(115200);
  delay(300);
  analogReadResolution(12);
  dht.begin();
  if (!espnowBegin()) {
    Serial.println("[node] ESP-NOW init failed, rebooting");
    delay(1000);
    ESP.restart();
  }
  Serial.print("[node] id=");
  Serial.print(NODE_ID);
  Serial.print(" mac=");
  Serial.println(WiFi.macAddress());
}

void loop() {
  uint32_t t0 = millis();
  sampleAndSend();
  uint32_t elapsed = millis() - t0;
  delay(elapsed < SEND_PERIOD_MS ? SEND_PERIOD_MS - elapsed : 0);
}
