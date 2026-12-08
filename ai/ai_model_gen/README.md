# ai/ai_model_gen/

Builds the GOOD / FAIR / POOR comfort classifier and converts it to a C header the
gateway compiles in. Run the scripts from this folder or anywhere: they resolve paths
relative to themselves.

## Files

| File | Purpose |
| --- | --- |
| `Clean_augment.py` | Step 1. Reads `../gateway_data/results (2).csv` (or a CSV given as the first argument), keeps rows where `gas_warm` is true, labels them `FAIR`, and adds one synthetic `GOOD` and one synthetic `POOR` row per real row. Writes `augmented_data.csv`. |
| `Train_model.py` | Step 2. Trains a `RandomForestClassifier` (30 trees, max depth 6, small enough for the ESP32) on `augmented_data.csv`, prints a test report and confusion matrix, saves `comfort_model.joblib`, then calls `export_header()`. Also provides `predict_comfort(sample)` for use from Python. |
| `export_model.py` | Step 3 (run automatically by step 2). Flattens every tree into arrays and writes `../../hardware/gateway_node/comfort_model.h` with `comfortModelProba(x, out)`. Thresholds are rounded to `float32` so the C code makes exactly the same splits as scikit-learn. |
| `augmented_data.csv` | Generated training data (real + augmented rows, `group_id`, `source`, `comfort_index`). |
| `comfort_model.joblib` | Generated model bundle: `{"model": ..., "features": [...]}`. |

## Usage

```bash
python Clean_augment.py                 # or: python Clean_augment.py path/to/export.csv
python Train_model.py                   # trains, saves, and rewrites comfort_model.h
python export_model.py out/path.h       # optional: export the saved model somewhere else
```

## Details worth knowing

- **Classes:** `0 = POOR`, `1 = FAIR`, `2 = GOOD`. A reading with `gas_warm = false`
  is not scored; it gets `-1` / `"False"` (both here and on the gateway).
- **Features, in order:** `gas_idx, humidity, light, noise, pm25, temp_c`.
- **Score on the gateway:** `comfort = 100 × (0.5 × P(FAIR) + P(GOOD))`.
- **Train/test split** uses `GroupShuffleSplit` on `group_id`, so a real row and the
  rows augmented from it never land on opposite sides of the split.
- **The labels are mostly synthetic.** Every real row is labelled `FAIR`; `GOOD` rows
  are slightly cooler and drier with low PM2.5, and `POOR` rows are much hotter,
  colder, more humid, drier or dustier (see `make_good` / `make_poor`). Test scores
  therefore measure how well the model learns those rules, not real comfort. Collect
  labelled data across real conditions before trusting it beyond a demo.
- `__pycache__/` is Python bytecode created when `Train_model.py` imports
  `export_model.py`; it can be deleted.
