"""
แปลง comfort_model.joblib (RandomForest) -> comfort_model.h (C สำหรับ ESP32)
ใช้: python Export_model.py                (อ่าน joblib ในโฟลเดอร์นี้ เขียน header ไปที่ hardware/gateway_node/)
     python Export_model.py out/path.h     (ระบุที่เขียนเอง)
ถูกเรียกอัตโนมัติจาก Train_model.py ทุกครั้งที่ train เสร็จ
"""
import sys
from pathlib import Path
import joblib
import numpy as np

BASE_DIR = Path(__file__).resolve().parent                      # .../ai/ai_model_gen
MODEL_PATH = BASE_DIR / "comfort_model.joblib"
DEFAULT_OUT = BASE_DIR.parent.parent / "hardware" / "gateway_node" / "comfort_model.h"


def export_header(model_path=MODEL_PATH, out_path=DEFAULT_OUT):
    bundle = joblib.load(model_path)
    model, features = bundle["model"], bundle["features"]
    classes = list(model.classes_)
    assert classes == [0, 1, 2], f"คาดว่า classes = [0,1,2] แต่ได้ {classes}"

    feat, thr, left, right, leaves, roots = [], [], [], [], [], []
    for est in model.estimators_:
        t = est.tree_
        base = len(feat)
        roots.append(base)
        for i in range(t.node_count):
            if t.children_left[i] == -1:                         # leaf
                v = t.value[i][0].astype(float)
                v = v / v.sum()
                feat.append(-1)
                thr.append(0.0)
                left.append(len(leaves))                         # index ใน CM_LEAF
                right.append(0)
                leaves.append(v)
            else:
                feat.append(int(t.feature[i]))
                thr.append(float(t.threshold[i]))
                left.append(base + int(t.children_left[i]))
                right.append(base + int(t.children_right[i]))

    def arr(vals, fmt):
        return ", ".join(fmt.format(v) for v in vals)

    def cf(v):
        """threshold -> ค่าคงที่ float32 ที่เทียบแล้วได้ผลตรงกับ sklearn เป๊ะ
        sklearn เทียบ float32(x) <= threshold(float64) จึงปัดลงเป็น float32 ตัวที่ <= threshold"""
        f32 = np.float32(v)
        if float(f32) > v:
            f32 = np.nextafter(f32, np.float32(-np.inf))
        t = f"{float(f32):.9g}"
        if "." not in t and "e" not in t:
            t += ".0"
        return t + "f"

    lines = [
        "// สร้างอัตโนมัติจาก Export_model.py — อย่าแก้มือ (train ใหม่แล้ว export ใหม่)",
        "#pragma once",
        "#include <stdint.h>",
        "",
        f"#define CM_N_TREES    {len(roots)}",
        f"#define CM_N_NODES    {len(feat)}",
        f"#define CM_N_FEATURES {len(features)}",
        "// ลำดับ feature ที่โมเดลคาดหวัง: " + ", ".join(features),
        "",
        f"static const uint16_t CM_ROOT[CM_N_TREES]  = {{{arr(roots, '{}')}}};",
        f"static const int8_t   CM_FEAT[CM_N_NODES]  = {{{arr(feat, '{}')}}};",
        f"static const float    CM_THR[CM_N_NODES]   = {{{', '.join(cf(v) for v in thr)}}};",
        f"static const uint16_t CM_LEFT[CM_N_NODES]  = {{{arr(left, '{}')}}};   // leaf: index ของ CM_LEAF",
        f"static const uint16_t CM_RIGHT[CM_N_NODES] = {{{arr(right, '{}')}}};",
        f"static const float    CM_LEAF[{len(leaves)}][3] = {{",
    ]
    for v in leaves:
        lines.append("  {" + ", ".join(f"{x:.5f}f" for x in v) + "},")
    lines += [
        "};",
        "",
        "// x[] เรียงตาม feature ข้างบน ; out[0..2] = ความน่าจะเป็นของ POOR(0), FAIR(1), GOOD(2)",
        "static inline void comfortModelProba(const float *x, float *out) {",
        "  out[0] = out[1] = out[2] = 0;",
        "  for (int t = 0; t < CM_N_TREES; t++) {",
        "    uint16_t n = CM_ROOT[t];",
        "    while (CM_FEAT[n] >= 0) n = (x[CM_FEAT[n]] <= CM_THR[n]) ? CM_LEFT[n] : CM_RIGHT[n];",
        "    const float *p = CM_LEAF[CM_LEFT[n]];",
        "    out[0] += p[0]; out[1] += p[1]; out[2] += p[2];",
        "  }",
        "  for (int c = 0; c < 3; c++) out[c] /= CM_N_TREES;",
        "}",
        "",
    ]
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("\n".join(lines), encoding="utf-8")
    print(f"เขียน {out_path}  ({len(roots)} trees, {len(feat)} nodes, ~{out_path.stat().st_size/1024:.1f} KB source)")
    return out_path


if __name__ == "__main__":
    export_header(out_path=sys.argv[1] if len(sys.argv) > 1 else DEFAULT_OUT)
