// aws_protocol.h - shared by sensor_node and gateway.
// Copy this file into BOTH sketch folders (Arduino only sees headers in the sketch folder).
#pragma once
#include <Arduino.h>
#include <esp_now.h>

#define AWS_PROTO_VERSION 1

// ESP-NOW only works if both radios are on the same Wi-Fi channel.
// Once the gateway joins a router for MQTT, it is forced onto the router's channel,
// so set this to your router's channel (or lock the router to it).
#define ESPNOW_CHANNEL 1

enum : uint8_t { PKT_DATA = 1, PKT_ACK = 2 };

// Node -> gateway. `light` is brightness (higher = brighter); `noise` is the
// peak-to-peak ADC swing of the mic over a short window (higher = louder).
typedef struct __attribute__((packed)) {
  uint8_t  version;
  uint8_t  type;       // PKT_DATA
  uint8_t  nodeId;
  uint8_t  seq;        // wraps at 255; retransmissions reuse the same seq
  uint32_t uptimeMs;
  float    tempC;
  float    humidity;
  uint16_t light;      // 0..4095
  uint16_t noise;      // 0..4095
  uint8_t  crc;        // CRC-8 over all previous bytes
} SensorPacket;

// Gateway -> node.
typedef struct __attribute__((packed)) {
  uint8_t version;
  uint8_t type;        // PKT_ACK
  uint8_t nodeId;
  uint8_t seq;         // seq being acknowledged
  uint8_t crc;
} AckPacket;

static inline uint8_t aws_crc8(const uint8_t *d, size_t n) {
  uint8_t c = 0;
  while (n--) {
    c ^= *d++;
    for (int i = 0; i < 8; i++) c = (c & 0x80) ? (uint8_t)((c << 1) ^ 0x07) : (uint8_t)(c << 1);
  }
  return c;
}

// ESP-NOW receive-callback signature differs between Arduino-ESP32 core 2.x and 3.x.
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  #define ESPNOW_RECV_ARGS const esp_now_recv_info_t *info, const uint8_t *data, int len
  #define ESPNOW_SRC_MAC   (info->src_addr)
#else
  #define ESPNOW_RECV_ARGS const uint8_t *mac, const uint8_t *data, int len
  #define ESPNOW_SRC_MAC   (mac)
#endif
