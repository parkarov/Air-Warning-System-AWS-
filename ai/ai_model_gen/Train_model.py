"""
ไฟล์ที่ 2: Train AI model
ใช้: python Train_model.py            (อ่าน augmented_data.csv ในโฟลเดอร์เดียวกัน)
ผลลัพธ์: comfort_model.joblib (อยู่โฟลเดอร์เดียวกับไฟล์นี้)

นำไปใช้งานในไฟล์อื่น:
    from Train_model import predict_comfort
"""
from pathlib import Path
import joblib
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.model_selection import GroupShuffleSplit
from sklearn.metrics import classification_report, confusion_matrix
from export_model import export_header

BASE_DIR = Path(__file__).resolve().parent            # .../ai/ai_model_gen
DATA_PATH = BASE_DIR / "augmented_data.csv"
MODEL_PATH = BASE_DIR / "comfort_model.joblib"
N_TREES = 30      # เล็กพอให้ใส่ ESP32
MAX_DEPTH = 6
FEATURES = ["gas_idx", "humidity", "light", "noise", "pm25", "temp_c"]
INDEX_TO_LABEL = {2: "GOOD", 1: "FAIR", 0: "POOR", -1: "False"}


def train():
    df = pd.read_csv(DATA_PATH)

    # แยก train/test ตาม group_id (row จริง + row ที่ augment จากมัน อยู่ฝั่งเดียวกัน)
    splitter = GroupShuffleSplit(n_splits=1, test_size=0.2, random_state=42)
    train_idx, test_idx = next(splitter.split(df, groups=df["group_id"]))
    train_df, test_df = df.iloc[train_idx], df.iloc[test_idx]

    model = RandomForestClassifier(n_estimators=N_TREES, max_depth=MAX_DEPTH, random_state=42)
    model.fit(train_df[FEATURES], train_df["comfort_index"])

    pred = model.predict(test_df[FEATURES])
    print("=== ผลบน test set ===")
    print(classification_report(test_df["comfort_index"], pred, labels=[0, 1, 2],
                                target_names=["POOR(0)", "FAIR(1)", "GOOD(2)"],
                                zero_division=0))
    print("Confusion matrix (แถว=จริง, คอลัมน์=ทำนาย):")
    print(confusion_matrix(test_df["comfort_index"], pred, labels=[0, 1, 2]))

    joblib.dump({"model": model, "features": FEATURES}, MODEL_PATH)
    print(f"\nบันทึกโมเดลที่ {MODEL_PATH}")
    export_header(MODEL_PATH)   # สร้าง comfort_model.h ให้ ESP32


def predict_comfort(sample: dict, bundle=None):
    """sample ต้องมี gas_warm + FEATURES ; return (comfort_index, label)
    ถ้า gas_warm เป็น False -> (-1, "False") โดยไม่เรียกโมเดล"""
    if not sample.get("gas_warm", False):
        return -1, INDEX_TO_LABEL[-1]
    bundle = bundle or joblib.load(MODEL_PATH)
    x = pd.DataFrame([[sample[f] for f in bundle["features"]]],
                     columns=bundle["features"])
    idx = int(bundle["model"].predict(x)[0])
    return idx, INDEX_TO_LABEL[idx]


if __name__ == "__main__":
    train()
    base = dict(gas_idx=96, humidity=59, light=3330, noise=150, pm25=2, temp_c=23.6)
    print("\n=== ตัวอย่างการใช้งาน ===")
    print("ปกติ         :", predict_comfort({**base, "gas_warm": True}))
    print("เย็น/แห้งนิด :", predict_comfort({**base, "gas_warm": True, "temp_c": 22.3, "humidity": 52}))
    print("ร้อนมาก      :", predict_comfort({**base, "gas_warm": True, "temp_c": 30}))
    print("gas ไม่ warm  :", predict_comfort({**base, "gas_warm": False}))