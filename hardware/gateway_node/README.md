# hardware/gateway_node/

Firmware for the **ESP32-S3 gateway**. It receives sensor packets from the nodes over
ESP-NOW, adds its own PM2.5 and gas readings, rates comfort with the on-device model,
drives the servo gauge, and publishes one JSON record per node to AWS IoT Core over
MQTT/TLS. It also accepts over-the-air (OTA) firmware updates through AWS IoT Jobs.

## Files

| File | Purpose |
| --- | --- |
| `gateway_node.ino` | The sketch: FreeRTOS tasks, sensing, AI, gauge, upload and OTA. |
| `aws_protocol.h` | ESP-NOW packet format, CRC-8 and channel. **Must be identical** to `../sensor_node/aws_protocol.h`. |
| `comfort_model.h` | Random-forest model as C arrays. **Generated** by `ai/ai_model_gen/Train_model.py`: do not edit by hand. |
| `sim_nodes.h` | Two simulated sensor nodes (`node-2`, `node-3`) that run inside the gateway. |
| `secret.h` | **Not committed. You create it** (see below). |

## Wiring

| Part | GPIO | Notes |
| --- | --- | --- |
| GP2Y1014AU0F Vo | 5 | Through a voltage divider (`PM_DIVIDER_RATIO = 1.5`). |
| GP2Y1014AU0F LED | 10 | With the 150 Ω resistor and 220 µF capacitor. |
| MQ-135 AO | 8 | Through a voltage divider (`MQ_DIVIDER_RATIO = 1.5`). |
| SG90 signal | 4 | Power the servo from a separate 5 V supply with a shared ground. |

Check each part on its own first with the sketches in [`../test/`](../test/).

## Setup

1. **Arduino IDE**, board *ESP32S3 Dev Module* (Arduino-ESP32 core 3.x; 2.x also works).
   Choose a **Partition Scheme with OTA** (two app slots), or OTA jobs are refused.
2. **Libraries:** *ESP32Servo*, *MQTT* by Joel Gaehwiler (`MQTTClient.h`), *ArduinoJson*.
3. **Create `secret.h`** next to the sketch:

   ```cpp
   #pragma once
   #define WIFI_SSID        "your-2.4GHz-ssid"
   #define WIFI_PASSWORD    "..."
   #define THINGNAME        "your-iot-thing-name"
   #define AWS_IOT_ENDPOINT "xxxxxxxx-ats.iot.<region>.amazonaws.com"
   static const char AWS_CERT_CA[]      PROGMEM = R"EOF(-----BEGIN CERTIFICATE-----
   ...Amazon Root CA 1...
   -----END CERTIFICATE-----)EOF";
   static const char AWS_CERT_CRT[]     PROGMEM = R"KEY(...device certificate...)KEY";
   static const char AWS_CERT_PRIVATE[] PROGMEM = R"KEY(...private key...)KEY";
   ```

4. **Wi-Fi channel:** ESP-NOW only works when the gateway and nodes share a channel, and
   joining the router forces the gateway onto the router's channel. At boot the gateway
   prints a warning if they differ; set `ESPNOW_CHANNEL` in `aws_protocol.h` (here **and**
   in `../sensor_node/`) to the router's channel.
5. Flash, then copy the gateway's MAC into `../sensor_node/gateway_config.h`. The boot log
   prints it (`gw MAC (paste into node GATEWAY_MAC): ...`) only when `LOG_ENABLED` is `1`,
   so turn that on for one boot if you need it.

## How it works

Five FreeRTOS tasks connected by queues:

| Task | Job |
| --- | --- |
| `rx` | Checks length, version and CRC of each packet, ACKs real nodes, drops duplicate `seq`s. |
| `senseAI` | Reads PM2.5 and the MQ-135 every 10 s, scores each packet with `comfortModelProba()`, builds the JSON record (at most one per node every 55 s), and sets the gauge target. |
| `gauge` | Moves the SG90 in 2° steps to the target, then cuts the PWM so it doesn't buzz. A move that takes over 3 s is abandoned. |
| `upload` | Keeps a 64-record ring buffer and publishes to topic `esp32/pub`; while offline it buffers and drops the oldest when full. Also handles OTA jobs. |
| `sim` | Feeds packets from the simulated nodes into the same queue as real ones. |

**Gauge:** follows node `GAUGE_NODE_ID` (1) only: POOR → 30°, FAIR → 100°, GOOD → 160°,
90° at start. It holds still while the gas sensor warms up (first 2 minutes) or when that
node has been silent for 150 s.

**Serial output:** every published record is echoed as a JSON line (`SERIAL_ECHO`);
status lines start with `#`. Set `LOG_ENABLED 1` for verbose logs.

## Configuration (top of `gateway_node.ino`)

| Define | Default | Effect |
| --- | --- | --- |
| `SIM_ENABLED` | `1` | `0` disables the simulated nodes. A real node that joins with a simulated id replaces it. |
| `SIM_MARK_SIMULATED` | `1` | Publish `"simulated": true` for simulated nodes. |
| `PUBLISH_MIN_INTERVAL_MS` | `55000` | Minimum time between cloud records per node. |
| `GAS_WARMUP_MS` | `120000` | MQ-135 warm-up before readings are scored. |
| `GAUGE_ANGLE_*`, `SERVO_*` | | Needle angles and servo motion. |
| `FW_VERSION`, `OTA_UPDATED` | `"1.0.0"`, `0` | See OTA below. |

Simulated node profiles (temperature, humidity, light, noise, send period) are in
`SIM_PROFILES` in `sim_nodes.h`.

## OTA updates via AWS IoT Jobs

1. Bump `FW_VERSION`, set `OTA_UPDATED 1`, and export the compiled binary.
2. Upload the `.bin` to S3 and create a presigned HTTPS URL.
3. Create an IoT Job for the thing with this document:

   ```json
   { "operation": "ota", "version": "1.0.1", "url": "https://...presigned-url..." }
   ```

The gateway reports `IN_PROGRESS`, downloads the image (closing MQTT during the download
to free heap), reports `SUCCEEDED` or `FAILED`, and reboots into the new build. A job
whose `version` equals the running `FW_VERSION` succeeds without flashing. The boot log
prints a flash self-check; `BAD` means OTA will fail with "Flash Read Failed".
