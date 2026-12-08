# ai/gateway_data/

Raw readings exported from the cloud, used as training input by
`../ai_model_gen/Clean_augment.py`.

## `results (2).csv`

64 records from `node-1`, one per minute, in the gateway's record format
(see the field table in the [root README](../../README.md#the-reading-record)).
Columns:

```text
device_id, ts, comfort, gas_idx, gas_warm, gw_ms, humidity, label, light,
noise, pm25, seq, simulated, temp_c, ts_synced, uptime_ms
```

`Clean_augment.py` drops the bookkeeping columns (`device_id`, `ts`, `comfort`, `gw_ms`,
`seq`, `simulated`, `ts_synced`, `uptime_ms`) and rows with `gas_warm = false`, keeping
the six sensor features.

## Adding data

Drop a new export here and either rename it to `results (2).csv` or pass its path:

```bash
python ../ai_model_gen/Clean_augment.py "new_export.csv"
```

It needs at least the columns `gas_idx, gas_warm, humidity, light, noise, pm25, temp_c`.
