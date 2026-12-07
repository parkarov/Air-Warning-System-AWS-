"""
ไฟล์ที่ 1: Cleaning + Data Augmentation
ใช้: python Clean_augment.py            (อ่าน ../gateway_data/results (2).csv)
     python Clean_augment.py path/to/file.csv   (ระบุไฟล์เอง)
ผลลัพธ์: augmented_data.csv (อยู่โฟลเดอร์เดียวกับไฟล์นี้)
"""
import sys
from pathlib import Path
import numpy as np
import pandas as pd

BASE_DIR = Path(__file__).resolve().parent            # .../ai/ai_model_gen
DEFAULT_CSV = BASE_DIR.parent / "gateway_data" / "results (2).csv"
CSV_PATH = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_CSV
OUTPUT_PATH = BASE_DIR / "augmented_data.csv"
AUG_PER_ROW = 1          # จำนวน GOOD และ POOR ที่สร้างเพิ่มต่อ 1 row จริง
RNG = np.random.default_rng(42)

LABEL_TO_INDEX = {"GOOD": 2, "FAIR": 1, "POOR": 0}
DROP_COLS = ["device_id", "ts", "comfort", "gw_ms", "seq",
             "simulated", "ts_synced", "uptime_ms"]

# ---------------- 1) Cleaning ----------------
df = pd.read_csv(CSV_PATH)
df = df.drop(columns=DROP_COLS, errors="ignore")
df = df[df["gas_warm"] == True].reset_index(drop=True)   # ตัด row ที่ gas_warm เป็น False
df["label"] = "FAIR"                                      # ทุกอันเป็น FAIR
df["group_id"] = df.index                                 # ไว้ใช้แยก train/test กันข้อมูลรั่ว
df["source"] = "real"
print(f"ข้อมูลจริงหลังทำความสะอาด: {len(df)} rows")

# ---------------- 2) Augmentation ----------------
# GOOD = temp/humidity ต่ำกว่าช่วง FAIR นิดหน่อย
# POOR = ต่ำเกิน / สูงเกิน หรืออากาศสกปรก (ปรับตัวเลขได้ตามเกณฑ์จริง)
def jitter(row):
    r = row.copy()
    r["light"] = row["light"] + RNG.normal(0, 40)
    r["noise"] = max(30, row["noise"] + RNG.normal(0, 15))
    r["gas_idx"] = row["gas_idx"] + RNG.normal(0, 0.5)
    r["pm25"] = max(0, row["pm25"] + RNG.normal(0, 1))
    r["source"] = "augmented"
    return r

def make_good(row):
    r = jitter(row)
    r["temp_c"] = row["temp_c"] - RNG.uniform(0.5, 2.0)
    r["humidity"] = row["humidity"] - RNG.uniform(3, 12)
    r["pm25"] = min(r["pm25"], 12)
    r["label"] = "GOOD"
    return r

def make_poor(row):
    r = jitter(row)
    kind = RNG.choice(["hot", "cold", "humid", "dry", "dirty"])
    if kind == "hot":
        r["temp_c"] = row["temp_c"] + RNG.uniform(3, 8)
    elif kind == "cold":
        r["temp_c"] = row["temp_c"] - RNG.uniform(4, 9)
    elif kind == "humid":
        r["humidity"] = row["humidity"] + RNG.uniform(15, 30)
    elif kind == "dry":
        r["humidity"] = row["humidity"] - RNG.uniform(22, 35)
    else:
        r["pm25"] = RNG.uniform(40, 120)
    r["label"] = "POOR"
    return r

extra = []
for _, row in df.iterrows():
    for _ in range(AUG_PER_ROW):
        extra.append(make_good(row))
        extra.append(make_poor(row))

out = pd.concat([df, pd.DataFrame(extra)], ignore_index=True)
out["humidity"] = out["humidity"].clip(0, 100)

# ---------------- 3) label -> comfort_index ----------------
out["comfort_index"] = out["label"].map(LABEL_TO_INDEX).astype(int)

out = out.round({"gas_idx": 1, "humidity": 1, "light": 0, "noise": 0,
                 "pm25": 1, "temp_c": 1})
out.to_csv(OUTPUT_PATH, index=False)
print(f"บันทึก {OUTPUT_PATH}: {len(out)} rows")
print(out["label"].value_counts().to_string())