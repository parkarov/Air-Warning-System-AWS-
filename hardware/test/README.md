# Standalone Hardware Tests

Each folder contains an Arduino sketch with the same name. Open the matching
`.ino` file in Arduino IDE and select the board used for that hardware.

| Folder / sketch | Board | Signal pin(s) | Notes |
| --- | --- | --- | --- |
| `DHT11/DHT11.ino` | ESP32 sensor node | GPIO4 (DATA) | Requires Adafruit DHT sensor and Adafruit Unified Sensor libraries. |
| `KY-037/KY-037.ino` | ESP32 sensor node | GPIO32 (AO) | Reports analog peak-to-peak values, not calibrated sound pressure. |
| `LDR-Module/LDR-Module.ino` | ESP32 sensor node | GPIO33 (AO) | Brightness proxy assumes the module's analog reading decreases as light increases. |
| `GP2Y1014AU0F/GP2Y1014AU0F.ino` | ESP32-S3 gateway | GPIO5 (Vo), GPIO10 (LED) | Follow the gateway wiring, including the 150 ohm LED resistor, 220 uF capacitor, and voltage divider. |
| `MQ-135/MQ-135.ino` | ESP32-S3 gateway | GPIO8 (AO) | Follow the gateway voltage-divider wiring. The relative index is not a ppm measurement. |
| `SG90/SG90.ino` | ESP32-S3 gateway | GPIO4 (signal) | Requires the ESP32Servo library and a suitable external 5 V servo supply with shared ground. |

These GPIO assignments match the existing firmware in `hardware/sensor_node`
and `hardware/gateway_node`. Use a common ground and do not connect sensor
outputs above the selected board's ADC input voltage. MQ-135 readings need
warm-up and calibration; the sketch marks its initial two-minute warm-up.
