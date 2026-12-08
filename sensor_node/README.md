# sensor_node/ (early prototype)

> **Superseded.** The current sensor node firmware is
> [`hardware/sensor_node/`](../hardware/sensor_node/), which sends to the gateway over
> ESP-NOW. This folder is kept for reference and for bench-testing sensors from a PC.

Before the ESP-NOW gateway existed, a node streamed readings over UART to a PC, where a
Python script checked and logged them.

| File | Purpose |
| --- | --- |
| [`sender/sender.ino`](sender/) | Reads the sensors once a second and sends framed, checksummed packets over USB serial and UART2. |
| `send.py` | PC side: reads those packets from a serial port, verifies them and logs to CSV. |
| `main.cpp` | Minimal sensor check: prints temperature, humidity, sound and light every 2 s at 115200 baud. Uses GPIO1/2 for sound/light (ESP32-S3); the repo-root `main.cpp` is the same with GPIO32/33 (ESP32). |

## Packet format

One ASCII line per reading, NMEA-style:

```text
$<seq>,<temp_C>,<humidity_%>,<sound_p2p>,<sound_digital>,<light>*<XX>
```

`XX` is the XOR of every character between `$` and `*`, in hex.

## Logging from a PC

1. Flash `sender/sender.ino` and connect the board by USB.
2. Install pyserial: `pip install pyserial`.
3. Set `PORT` at the top of `send.py` (default `COM5`); the baud rate is 1,000,000.
4. Run `python send.py`. Each good packet is printed and appended to `sensor_log.csv` in
   the current folder (the file is overwritten on each run). Press Ctrl+C to stop; it prints
   counts of good, bad (checksum or format) and lost (gaps in `seq`) packets.

Close the Arduino Serial Monitor first: only one program can hold the port.
