# sensor_node/sender/ (early prototype)

> **Superseded** by [`hardware/sensor_node/`](../../hardware/sensor_node/).

`sender.ino` reads the node's sensors once a second and writes each reading as a framed
packet (`$...*XX`, see [`../README.md`](../README.md#packet-format)) to two places at
**1,000,000 baud**:

- `Serial` (USB), for `../send.py` on a PC;
- `Serial2` on RX GPIO18 / TX GPIO17, for another board.

## Wiring (ESP32)

| Sensor | GPIO | Notes |
| --- | --- | --- |
| DHT11 DATA | 4 | Last good value is resent when a read fails. |
| KY-037 AO | 32 | Peak-to-peak over 50 ms. |
| KY-037 DO | 6 | Digital threshold output, sent as 0/1. |
| LDR | 33 | `LDR_HAS_ANALOG 1` for a 4-pin module (AO, 0–4095); `0` for a 3-pin module (DO, 0/1). |

Library: *DHT sensor library* (Adafruit), with *Adafruit Unified Sensor*.

GPIO6 is wired to the SPI flash on most ESP32 modules (WROOM/WROVER), so the KY-037 DO
pin may need moving to a free GPIO on those boards.
