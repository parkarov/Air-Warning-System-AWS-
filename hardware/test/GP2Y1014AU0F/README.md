# GP2Y1014AU0F test

Pulses the Sharp dust sensor's IR LED and samples its output 280 µs later, as the
datasheet specifies, printing the raw ADC value and millivolts about 10 times a second.

- **Board:** ESP32-S3 (gateway)
- **Wiring:** Vo → GPIO5 through the voltage divider; LED → GPIO10 with the 150 Ω
  resistor and 220 µF capacitor
- **Libraries:** none
- **Serial:** 115200 baud

Example output:

```text
Raw: 512 | ADC mV: 410
```

The printed mV is at the ESP32 pin, after the divider. The gateway multiplies it by
`PM_DIVIDER_RATIO` (1.5), subtracts the clean-air voltage (0.4 V) and scales to µg/m³.
Use this sketch to find your clean-air voltage: note the reading in clean air and set
`PM_CLEAN_AIR_V` in `gateway_node.ino` to match. Blowing dust or smoke past the sensor
should raise the reading clearly.
