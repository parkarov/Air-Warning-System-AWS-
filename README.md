# Air Warning System (AWS)

https://github.com/parkarov/Air-Warning-System-AWS-

Indoor air-quality and comfort monitoring for study spaces. Sensor nodes measure
temperature, humidity, light and noise in each zone; a gateway adds PM2.5 and gas
readings, runs a small on-device AI model that rates each zone **GOOD / FAIR / POOR**,
moves a physical needle gauge, and publishes the readings to AWS IoT Core. A web
dashboard and a LINE bot show which zones are best to work in.


Figma prototype: <https://www.figma.com/proto/ljeFcZjbI6VVqxWPyGynmm/Untitled?node-id=1-2&p=f&t=hp49BX68CsD56IWb-0&scaling=contain&content-scaling=fixed&page-id=0%3A1&starting-point-node-id=1%3A2>

## How the pieces fit

```text
 sensor_node (ESP32)            gateway_node (ESP32-S3)                     Cloud
 DHT11, LDR, KY-037   ──ESP-NOW──►  + GP2Y1014AU0F (PM2.5), MQ-135 (gas)
 one packet / 5 s     ◄──ACK─────   + comfort model (random forest)    ──MQTT/TLS──► AWS IoT Core
                                    + SG90 servo gauge                              (topic esp32/pub)
                                    + 2 simulated nodes (node-2, node-3)                 │
                                                                                         ▼
                                                                 storage + HTTPS API (Lambda function URL)
                                                                     │                      │
                                                                     ▼                      ▼
                                                          dashboard/ (Next.js)      linebot/ (LINE bot)
```

The cloud side between IoT Core and the HTTPS API (IoT rule, storage, Lambda) is
configured in the AWS console and is not in this repository.

## Directories

| Directory | What it is |
| --- | --- |
| [`hardware/`](hardware/) | Current firmware: [`sensor_node/`](hardware/sensor_node/), [`gateway_node/`](hardware/gateway_node/), and per-sensor [`test/`](hardware/test/) sketches. |
| [`ai/`](ai/) | Python pipeline that cleans gateway data, trains the comfort model and exports it as a C header for the gateway. |
| [`dashboard/`](dashboard/) | Next.js web dashboard: rankings, campus map and per-zone charts. |
| [`linebot/`](linebot/) | LINE Messaging API bot (Express on Vercel) with live status cards and a scheduled daily report. |
| [`sensor_node/`](sensor_node/) | Early prototype: UART sender sketch and a Python serial logger. Superseded by `hardware/sensor_node/`. |
| `main.cpp` | Early single-board sensor test (DHT11 + sound + LDR printed to serial). Same as `sensor_node/main.cpp` with ESP32 pins 32/33. |

## The reading record

Every component downstream of the gateway uses the same JSON record (built in
`hardware/gateway_node/gateway_node.ino`, one per node at most every 55 s):

| Field | Meaning |
| --- | --- |
| `device_id` | `node-1`, `node-2`, … |
| `ts`, `ts_synced` | Epoch ms; `ts_synced` is `false` when the gateway had no NTP time and `ts` is uptime. |
| `seq`, `uptime_ms`, `gw_ms` | Node sequence number (wraps at 255), node uptime, gateway uptime. |
| `temp_c`, `humidity` | From the node's DHT11. |
| `light`, `noise` | Raw 12-bit ADC values (0–4095): LDR brightness and microphone peak-to-peak. Unitless. |
| `pm25` | µg/m³ from the gateway's dust sensor. |
| `gas_idx`, `gas_warm` | Relative 0–100 MQ-135 index; `gas_warm` is `false` for the first 2 minutes after boot. |
| `comfort`, `comfort_index`, `label` | Model score 0–100, class `0/1/2`, and `POOR/FAIR/GOOD`. While the gas sensor warms up these are `-1`, `-1` and `"False"`. |
| `simulated`, `ota_updated` | Whether the record came from a simulated node / an over-the-air build. |

Zones are mapped from `device_id` in two places that must stay in step:
`DEVICES` in `dashboard/app/data/sensors.ts` and `linebot/Functions/Sensors.js`.
Currently `node-1/2/3` are Central Library Zones A, B and C.

## Getting started

- **Firmware:** see [`hardware/README.md`](hardware/README.md). Flash the gateway first,
  copy its MAC into `hardware/sensor_node/gateway_config.h`, then flash the node.
- **Model:** `cd ai/ai_model_gen && python Train_model.py` regenerates
  `hardware/gateway_node/comfort_model.h`.
- **Dashboard:** `cd dashboard && npm install && npm run dev` (needs `SENSOR_API_KEY` in `.env`).
- **LINE bot:** `cd linebot && npm install && npm run dev` (see its README for the `.env`).

Never commit `.env` files or `hardware/gateway_node/secret.h`: they hold Wi-Fi
passwords, AWS IoT certificates and API keys.
