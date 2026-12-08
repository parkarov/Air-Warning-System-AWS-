# DHT11 test

Reads the DHT11 temperature/humidity sensor every 2 seconds and prints the values.

- **Board:** ESP32 (sensor node)
- **Wiring:** DATA → GPIO4, plus VCC and GND
- **Libraries:** *DHT sensor library* and *Adafruit Unified Sensor* (Adafruit)
- **Serial:** 115200 baud

Example output:

```text
Temperature: 27.0 C | Humidity: 62.0 %
```

`ERROR: DHT11 read failed` means no valid reply: check power, the data wire and the
pull-up (most breakout modules include one). An occasional miss is normal; the real
firmware resends the last good value.
