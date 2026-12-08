# ai/

The comfort model: how real gateway readings become the random-forest classifier that
runs on the ESP32-S3 gateway.

| Directory | Contents |
| --- | --- |
| [`gateway_data/`](gateway_data/) | Raw records exported from the cloud (the input). |
| [`ai_model_gen/`](ai_model_gen/) | Scripts to clean/augment the data, train the model and export it to C. |

## Pipeline

```text
gateway_data/results (2).csv
        │  Clean_augment.py
        ▼
ai_model_gen/augmented_data.csv
        │  Train_model.py  (calls export_model.py)
        ▼
ai_model_gen/comfort_model.joblib  +  hardware/gateway_node/comfort_model.h
```

Then rebuild and flash `hardware/gateway_node/`. The model's input order
(`gas_idx, humidity, light, noise, pm25, temp_c`) is fixed in both `Train_model.py`
and `predictComfort()` in `gateway_node.ino`; change them together.

## Requirements

Python 3 with `pandas`, `numpy`, `scikit-learn` and `joblib`:

```bash
pip install pandas numpy scikit-learn joblib
```
