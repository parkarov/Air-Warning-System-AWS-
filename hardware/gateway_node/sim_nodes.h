// sim_nodes.h - simulated sensor nodes, run inside the gateway.
//
// Each entry in SIM_PROFILES acts like one more ESP32 running sensor_node.ino:
//   - one packet every SIM_SEND_PERIOD_MS, seq wraps at 255, uptimeMs counts from the
//     node's own boot (a few seconds after the gateway's)
//   - the DHT11 misses a read now and then, so the last good value is sent again
//   - a lost ACK makes the node resend the same seq (the gateway's de-dup drops it)
//   - now and then every retry fails and that seq never arrives
// The gateway pushes these packets into the same queue as ESP-NOW packets, so from there on
// (CRC check, de-dup, AI, publish, store-and-forward) they take the real code path.
//
// Readings drift slowly around each profile, follow the day once the gateway has NTP time
// (warmest mid-afternoon, dampest before dawn, quieter outside library hours), and the
// noise has short loud spells.
#pragma once
#include <Arduino.h>
#include <math.h>
#include "aws_protocol.h"

// How often each simulated node sends a packet. CHANGE THE SIMULATED INTERVAL HERE.
// The gateway also turns at most one packet per node into a cloud record every PUBLISH_MIN_INTERVAL_MS
// (gateway_node.ino). With this >= PUBLISH_MIN_INTERVAL_MS every packet is published; with it shorter,
// only the first packet after each PUBLISH_MIN_INTERVAL_MS is.
#define SIM_SEND_PERIOD_MS     60000UL // 1 min (the real sensor_node.ino sends every SEND_PERIOD_MS = 5 s)
#define SIM_ACK_TIMEOUT_MS     120UL   // = ACK_TIMEOUT_MS in sensor_node.ino
#define SIM_DHT_FAIL_PER_MILLE 15      // DHT11 read fails: last good value is sent
#define SIM_ACK_LOST_PER_MILLE 30      // ACK lost: the gateway gets the same seq twice
#define SIM_DROP_PER_MILLE     5       // every retry lost: this seq never arrives

struct SimProfile {
  uint8_t  id;           // nodeId, published as "node-<id>". Keep clear of real nodes.
  float    tempC;        // typical temperature, C
  float    humidity;     // typical humidity, %RH
  float    light;        // typical LDR value, 0..4095, higher = brighter (as sensor_node sends it)
  float    noise;        // typical mic peak-to-peak, 0..4095
  float    tempSwing;    // +/- C over the day (only once NTP time is set)
  float    humSwing;     // +/- %RH over the day (only once NTP time is set)
  float    burstChance;  // chance per packet that a loud spell starts (talking, chairs)
  uint32_t bootDelayMs;  // node powers on this long after the gateway
};

static const SimProfile SIM_PROFILES[] = {
  // node-2 -> Central Library, Zone B (2nd floor): cool, dry, quiet
  {2, 22.3f, 52.0f, 3420.0f, 110.0f, 0.6f, 3.0f, 0.03f, 7000},
  // node-3 -> Central Library, Zone C (4th floor north side): warm, humid, busy
  {3, 27.8f, 69.0f, 3220.0f, 210.0f, 1.0f, 4.0f, 0.10f, 12000},
};
static const size_t SIM_COUNT = sizeof(SIM_PROFILES) / sizeof(SIM_PROFILES[0]);

typedef void (*SimEmitFn)(const SensorPacket &p);

struct SimState {
  uint32_t     bootMs, nextMs, lastStepMs;
  uint8_t      seq;
  float        dT, dH, dL, dN;   // slow drift away from the profile
  float        lastT, lastH;     // last good DHT11 reading
  uint8_t      burstLeft;        // packets left in the current loud spell
  float        burstLevel;
  bool         dupPending;       // a resend of `dup` is due at dupAtMs
  uint32_t     dupAtMs;
  SensorPacket dup;
};

static SimState      gSim[SIM_COUNT];
static volatile bool gSimYielded[SIM_COUNT];  // set from rxTask, read by the sim task

static inline float simUniform() { return random(0, 1000000) / 1000000.0f; }  // [0, 1)

static inline float simGauss() {  // standard normal (Box-Muller)
  float u1 = (random(0, 1000000) + 1) / 1000001.0f;
  return sqrtf(-2.0f * logf(u1)) * cosf(6.2831853f * simUniform());
}

// One step of a random walk that wanders with spread `sd` and is pulled back over `tauS` seconds.
static inline float simDrift(float x, float dtS, float tauS, float sd) {
  float k = expf(-dtS / tauS);
  return x * k + sd * sqrtf(1.0f - k * k) * simGauss();
}

static inline float simClamp(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }

static inline void simRead(SimState &s, const SimProfile &pr, uint32_t nowMs, int64_t epochMs,
                    float &t, float &h, uint16_t &light, uint16_t &noise) {
  float dtS = (nowMs - s.lastStepMs) / 1000.0f;
  s.lastStepMs = nowMs;
  s.dT = simDrift(s.dT, dtS, 1200, 0.35f);  // C
  s.dH = simDrift(s.dH, dtS, 900, 1.2f);    // %RH
  s.dL = simDrift(s.dL, dtS, 600, 60.0f);   // ADC counts
  s.dN = simDrift(s.dN, dtS, 300, 0.15f);   // fraction of the typical noise

  float dayT = 0, dayH = 0, open = 1;
  if (epochMs > 0) {
    float hr = (float)(((epochMs / 60000) + 7 * 60) % 1440) / 60.0f;  // Bangkok time, UTC+7
    dayT = pr.tempSwing * cosf(6.2831853f * (hr - 15) / 24);
    dayH = pr.humSwing * cosf(6.2831853f * (hr - 5) / 24);
    open = 1 / (1 + expf(-(hr - 8) * 2)) - 1 / (1 + expf(-(hr - 20) * 2));  // ~08:00-20:00
  }

  // DHT11: one decimal; a missed read resends the last good value, as sensor_node does.
  if (isnan(s.lastT) || random(0, 1000) >= SIM_DHT_FAIL_PER_MILLE) {
    s.lastT = roundf((pr.tempC + dayT + s.dT + 0.05f * simGauss()) * 10) / 10;
    s.lastH = roundf(simClamp(pr.humidity + dayH + s.dH + 0.2f * simGauss(), 20, 95) * 10) / 10;
  }
  t = s.lastT;
  h = s.lastH;

  light = (uint16_t)lroundf(simClamp(pr.light + s.dL + 12.0f * simGauss(), 0, 4095));

  float n = pr.noise * (0.6f + 0.4f * open) * (1 + s.dN) * (1 + 0.22f * simGauss());
  if (s.burstLeft == 0 && simUniform() < pr.burstChance * open) {
    s.burstLeft = (uint8_t)random(1, 6);
    s.burstLevel = pr.noise * (0.5f + simUniform());
  }
  if (s.burstLeft) {
    n += s.burstLevel * (0.6f + 0.4f * simUniform());
    s.burstLeft--;
  }
  float quiet = 55.0f + 8.0f * simGauss();  // a KY-037 never reads silent: ADC + mic hiss
  noise = (uint16_t)lroundf(simClamp(n < quiet ? quiet : n, 0, 4095));
}

static inline void simNodesInit(uint32_t nowMs) {
  for (size_t i = 0; i < SIM_COUNT; i++) {
    SimState &s = gSim[i];
    s.bootMs = nowMs + SIM_PROFILES[i].bootDelayMs;
    s.nextMs = s.bootMs + 400 + random(0, 200);  // sensor_node: setup(), then the first loop()
    s.lastStepMs = s.nextMs;
    s.seq = 0;
    s.dT = 0.35f * simGauss();
    s.dH = 1.2f * simGauss();
    s.dL = 60.0f * simGauss();
    s.dN = 0.15f * simGauss();
    s.lastT = s.lastH = NAN;
    s.burstLeft = 0;
    s.burstLevel = 0;
    s.dupPending = false;
    gSimYielded[i] = false;
  }
}

// Hands every packet due by `nowMs` to `emit`. epochMs is wall-clock time, or 0 before NTP sync.
// Call it every few tens of ms.
static inline void simNodesPoll(uint32_t nowMs, int64_t epochMs, SimEmitFn emit) {
  for (size_t i = 0; i < SIM_COUNT; i++) {
    SimState &s = gSim[i];
    const SimProfile &pr = SIM_PROFILES[i];
    if (gSimYielded[i]) continue;

    if (s.dupPending && (int32_t)(nowMs - s.dupAtMs) >= 0) {
      emit(s.dup);
      s.dupPending = false;
    }
    if ((int32_t)(nowMs - s.nextMs) < 0) continue;

    float t, h;
    uint16_t light, noise;
    simRead(s, pr, nowMs, epochMs, t, h, light, noise);

    SensorPacket p;
    p.version  = AWS_PROTO_VERSION;
    p.type     = PKT_DATA;
    p.nodeId   = pr.id;
    p.seq      = s.seq++;
    p.uptimeMs = nowMs - s.bootMs;
    p.tempC    = t;
    p.humidity = h;
    p.light    = light;
    p.noise    = noise;
    p.crc      = aws_crc8((const uint8_t *)&p, sizeof(p) - 1);

    long roll = random(0, 1000);
    if (roll >= SIM_DROP_PER_MILLE) emit(p);
    if (roll >= SIM_DROP_PER_MILLE && roll < SIM_DROP_PER_MILLE + SIM_ACK_LOST_PER_MILLE) {
      s.dup = p;  // ACK lost: same packet again after the ACK timeout + backoff
      s.dupPending = true;
      s.dupAtMs = nowMs + SIM_ACK_TIMEOUT_MS + 20 + random(0, 30);
    }

    // sensor_node keeps a fixed period from one loop() to the next, retries included.
    s.nextMs += SIM_SEND_PERIOD_MS + random(0, 2);
    if ((int32_t)(nowMs - s.nextMs) >= 0) s.nextMs = nowMs + SIM_SEND_PERIOD_MS;  // fell behind
  }
}

// A real ESP-NOW node turned up with a simulated node's id: stop simulating that id so the
// two never mix. Returns true only the first time, so the caller can log it.
static inline bool simNodesYield(uint8_t id) {
  for (size_t i = 0; i < SIM_COUNT; i++) {
    if (SIM_PROFILES[i].id == id && !gSimYielded[i]) {
      gSimYielded[i] = true;
      return true;
    }
  }
  return false;
}

// True while `id` is being simulated (not yet taken over by a real node).
static inline bool simNodesIsActive(uint8_t id) {
  for (size_t i = 0; i < SIM_COUNT; i++)
    if (SIM_PROFILES[i].id == id) return !gSimYielded[i];
  return false;
}