# Air Warning System (AWS)

An embedded indoor air-quality and comfort monitoring system. AWS
collects environmental data from sensors, processes the readings on an
ESP32-based system, and provides information about indoor conditions.
The gateway is designed to run on-device AI for predicting air comfort
and to control a servo-based visual meter.

## Project Structure

The hardware firmware is organized into three directories:

``` text
.
├── sensor_node/
├── gateway_node/
└── test/
```

  -----------------------------------------------------------------------
  Directory                           Purpose
  ----------------------------------- -----------------------------------
  `sensor_node/`                      Firmware for the sensor node.
                                      Collects environmental readings and
                                      sends sensor data to the gateway.

  `gateway_node/`                     Firmware for the ESP32-S3 gateway.
                                      Receives sensor data, performs
                                      processing and on-device AI, and
                                      controls the meter actuator.

  `test/`                             Standalone tests for checking
                                      sensor functionality and verifying
                                      that individual sensors produce
                                      usable readings before integration.
  -----------------------------------------------------------------------

## Hardware Components

The project proposal's bill of materials lists the following sensors and
actuator:

  Component      Function                                    Quantity
  -------------- ----------------------------------------- ----------
  GP2Y1014AU0F   PM2.5 optical dust sensor                          1
  AB045 MQ-135   Air-quality and hazardous-gas detection            1
  DHT11          Temperature and humidity measurement               1
  KY-037         Noise-level sensing                                1
  LDR Module     Light-intensity sensing                            1
  SG90           Servo actuator for the visual meter                1

### Controller Boards

-   **Sensor node:** ESP32-based node for collecting sensor readings.
-   **Gateway node:** ESP32-S3-based gateway for receiving and
    processing sensor data, running on-device AI, and controlling the
    meter.

> Exact board variants, GPIO assignments, wiring, and power requirements
> should be documented alongside the corresponding firmware once
> finalized.

## System Overview

1.  The sensor node collects environmental readings, including noise,
    temperature, humidity, and light intensity.
2.  Sensor readings are transmitted to the gateway.
3.  The ESP32-S3 gateway receives the data and processes the indoor
    air-quality information.
4.  On-device AI estimates indoor air comfort.
5.  The gateway controls the servo actuator to display the result on the
    physical meter.
6.  The wider system is designed to send data to the cloud for
    monitoring and to support a dashboard and LINE bot.

The proposal specifies MQTT communication and AWS IoT Core for cloud
connectivity. It also describes acknowledgement/retry handling,
store-and-forward buffering, MQTT over TLS, and OTA firmware updates as
planned system features.

## Simulated Nodes

The gateway can run two simulated sensor nodes, `node-2` and `node-3`
(`gateway_node/sim_nodes.h`). Each behaves like another board running
`sensor_node.ino`: a packet every 5 s, its own `seq` and uptime, the
odd DHT11 miss, lost ACK (resent `seq`) and dropped packet. Their
packets go through the same de-dup, AI, publish and buffering code as
real ESP-NOW packets, and the dashboard and LINE bot map them to
Central Library Zone B and Zone C.

-   `SIM_ENABLED` in `gateway_node.ino`: `0` turns them off.
-   `SIM_MARK_SIMULATED`: `1` publishes `"simulated": true` for them.
-   Levels per node (temperature, humidity, light, noise) are in
    `SIM_PROFILES`. If a real node joins with one of their ids, that
    simulated node stops.

## Testing Sensors

The `test/` directory contains standalone programs used to test sensor
functionality independently of the complete system.

Use this directory to: - Check that each sensor is connected and
responding. - Read and inspect raw sensor values. - Verify that readings
change in response to environmental changes. - Debug sensor wiring and
hardware issues. - Confirm basic sensor operation before integrating the
sensor with `sensor_node/` or `gateway_node/`.

Sensor tests are for hardware verification; they are separate from the
integrated application firmware.

## Development Notes

-   Develop and test individual sensors in `test/` before integrating
    them into the main firmware.
-   Keep sensor-node and gateway-node responsibilities separate.
-   Record GPIO assignments, wiring diagrams, supply voltages, and
    calibration notes in the relevant directory when they are
    established.
-   Do not commit AWS credentials, private keys, certificates, Wi-Fi
    passwords, or other secrets to the repository.

## Project

**Name:** Air Warning System (AWS)

**Purpose:** Monitor indoor environmental conditions and estimate indoor
comfort to help users choose suitable places to work or study.
