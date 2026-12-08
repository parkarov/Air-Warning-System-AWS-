# KY-037 test

Samples the KY-037 microphone module's analog output for 50 ms and prints the minimum,
maximum and peak-to-peak swing, 4 times a second.

- **Board:** ESP32 (sensor node)
- **Wiring:** AO → GPIO32, plus VCC and GND
- **Libraries:** none
- **Serial:** 115200 baud

Example output:

```text
AO min: 1840 | max: 1990 | peak-to-peak: 150
```

Peak-to-peak is the loudness proxy the sensor node sends as `noise`. It is a raw ADC
swing, **not decibels**. Clapping or talking near the mic should raise it. If it stays
near 0 or the min/max sit at 0 or 4095, turn the module's trim potentiometer until the
quiet-room reading sits mid-range.
