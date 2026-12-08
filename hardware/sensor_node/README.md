# hardware/sensor_node/

Firmware for a **sensor node** (ESP32). Every 5 seconds it reads temperature, humidity,
light and noise and sends them to the gateway over ESP-NOW, retrying until the gateway
acknowledges.

## Files

| File | Purpose |
| --- | --- |
| `sensor_node.ino` | The sketch. `NODE_ID` at the top sets the node's id (`node-<id>` in the cloud). |
| `aws_protocol.h` | Packet format, CRC-8 and ESP-NOW channel. **Must be identical** to `../gateway_node/aws_protocol.h`: Arduino only sees headers in the sketch folder, so it is copied, not shared. |
| `gateway_config.h` | The gateway's MAC address (`GATEWAY_MAC`). |

## Wiring

| Sensor | GPIO | Notes |
| --- | --- | --- |
| DHT11 DATA | 4 | |
| LDR module AO | 33 | ADC1. Set `LDR_BRIGHT_IS_LOW 1` if your module reads lower when brighter. |
| KY-037 AO | 32 | ADC1. Noise is the peak-to-peak swing over 50 ms, not dB. |

Check each sensor on its own first with the sketches in [`../test/`](../test/).

## Setup

1. Arduino IDE, an ESP32 board, Arduino-ESP32 core 3.x (2.x also works).
2. Libraries: *DHT sensor library* and *Adafruit Unified Sensor* (both Adafruit).
3. Flash the gateway first and put its Wi-Fi STA MAC in `gateway_config.h`.
4. Give each node a unique `NODE_ID`. Ids 2 and 3 are used by the gateway's simulated
   nodes; a real node with one of those ids takes over from the simulated one.
5. Make sure `ESPNOW_CHANNEL` in `aws_protocol.h` matches the gateway's router channel.
6. Add the new id to `DEVICES` in `dashboard/app/data/sensors.ts` and
   `linebot/Functions/Sensors.js`, or its readings won't be shown.

## Behaviour

- **Packet:** `SensorPacket` (version, type, node id, `seq` wrapping at 255, uptime,
  temperature, humidity, light 0–4095, noise 0–4095, CRC-8).
- **Reliability:** up to 4 sends per reading, each waiting 120 ms for an `AckPacket`
  with the same `seq`, with backoff and jitter between attempts. A resend reuses the
  `seq`, and the gateway drops the duplicate.
- **DHT11 misses:** the last good temperature and humidity are sent again. Nothing is
  sent until the first good reading.
- **Serial (115200):** each reading, then `delivered (ACK ok)` or `DROPPED after retries`.
