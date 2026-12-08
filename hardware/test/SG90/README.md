# SG90 test

Sweeps the SG90 servo that drives the comfort gauge from 10° to 170° and back to 90°,
in 2° steps, printing each position it reaches.

- **Board:** ESP32-S3 (gateway)
- **Wiring:** signal → GPIO4; power from an **external 5 V supply** with its ground
  shared with the ESP32
- **Libraries:** *ESP32Servo*
- **Serial:** 115200 baud

Example output:

```text
Servo position: 10 degrees
Servo position: 170 degrees
Servo position: 90 degrees
```

The sweep stops short of 0° and 180° to avoid pushing against the end stops. Use it to
check where the needle points on your dial; the gateway uses 30° (POOR), 100° (FAIR) and
160° (GOOD), set by `GAUGE_ANGLE_*` in `gateway_node.ino`. If the board resets as the
servo moves, the servo is drawing power from the ESP32: use the external supply.
