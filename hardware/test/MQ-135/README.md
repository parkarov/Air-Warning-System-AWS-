# MQ-135 test

Reads the MQ-135 gas sensor once a second and prints the corrected voltage and the same
0–100 relative gas index the gateway publishes as `gas_idx`.

- **Board:** ESP32-S3 (gateway)
- **Wiring:** AO → GPIO8 through the voltage divider (ratio 1.5), plus VCC and GND
- **Libraries:** none
- **Serial:** 115200 baud

Example output:

```text
AO corrected: 1620 mV | relative gas index: 48.2 / 100 | warmed up
```

- The heater needs time: the sketch says `warming up` for the first 2 minutes, and the
  gateway doesn't score comfort until then. Readings keep settling for longer on a new
  sensor.
- The index maps 800 mV → 0 and 2500 mV → 100 (`MQ135_CLEAN_AIR_MV`, `MQ135_BAD_AIR_MV`).
  It is a **relative** indicator, not ppm. Adjust both values here and the matching
  `GAS_CLEAN_MV` / `GAS_BAD_MV` in `gateway_node.ino` to suit your sensor.
- Never connect AO straight to the pin: the module output can exceed the ESP32's ADC range.
