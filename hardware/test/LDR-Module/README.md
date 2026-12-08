# LDR module test

Averages 8 readings of the light-dependent-resistor module's analog output and prints
the raw value and a brightness value, twice a second.

- **Board:** ESP32 (sensor node)
- **Wiring:** AO → GPIO33, plus VCC and GND (use a 4-pin module with an AO pin)
- **Libraries:** none
- **Serial:** 115200 baud

Example output:

```text
ADC raw: 3390 / 4095 | brightness proxy: 3390
```

Cover the LDR, then shine a light on it. If **brightness** goes *down* when it gets
brighter, set `LDR_BRIGHT_IS_LOW 1`, here and in `../../sensor_node/sensor_node.ino`, so
that higher always means brighter.
