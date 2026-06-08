"""
Synthetic dataset generator and trainer for the HASAD disease risk Random Forest model.

Dataset: 6,000 rows (1,000 per crop) for six Jordanian crops.
Technique: Gaussian decision clouds around agronomic risk thresholds.

Run from the backend directory:
    python -m app.ml.train_risk_model

Outputs:
    backend/app/ml/models/risk_model.joblib
    backend/app/ml/models/scaler.joblib
"""

import os
import numpy as np
import joblib
from sklearn.ensemble import RandomForestClassifier
from sklearn.preprocessing import StandardScaler
from sklearn.model_selection import train_test_split
from sklearn.metrics import classification_report

# ─── Paths ────────────────────────────────────────────────────────────────────
MODELS_DIR  = os.path.join(os.path.dirname(__file__), "models")
MODEL_PATH  = os.path.join(MODELS_DIR, "risk_model.joblib")
SCALER_PATH = os.path.join(MODELS_DIR, "scaler.joblib")

# ─── Label encoding ───────────────────────────────────────────────────────────
RISK_LOW  = 0
RISK_MED  = 1
RISK_HIGH = 2

CROPS    = ["TOMATO", "OLIVE", "MEDJOOL_DATE", "CITRUS", "CUCUMBER", "EGGPLANT"]
CROP_ENC = {c: i for i, c in enumerate(CROPS)}

# ─── Decision clouds ──────────────────────────────────────────────────────────
# Feature order: [temperature_c, humidity_pct, wind_speed_mps, rainfall_mm, cloud_pct]
# Each entry: (mean, std) drawn from Jordanian agronomic standards.
#
# Rules of thumb used:
#   • Fungal pathogens thrive at 15-25 °C, RH > 80 %, after rainfall
#   • Dry / hot conditions suppress most foliar diseases
#   • Low wind (< 2 m/s) maintains leaf wetness and spore density

PROFILES = {
    # ── Tomato: Early & Late Blight ───────────────────────────────────────
    "TOMATO": {
        RISK_LOW:  [(34, 5), (38, 9), (3.5, 1.5), (0.2, 0.5), (17, 12)],
        RISK_MED:  [(27, 4), (73, 7), (2.1, 1.0), (4.5, 3.5), (52, 14)],
        RISK_HIGH: [(22, 3), (89, 4), (0.9, 0.7), (9,   4),   (83,  8)],
    },
    # ── Olive: Peacock Spot & Verticillium ────────────────────────────────
    "OLIVE": {
        RISK_LOW:  [(30, 6), (42, 9), (4.0, 1.5), (0.4, 0.8), (24, 12)],
        RISK_MED:  [(21, 4), (66, 7), (2.0, 1.0), (3.5, 3.0), (54, 13)],
        RISK_HIGH: [(17, 3), (84, 5), (0.8, 0.7), (13,  5),   (78,  9)],
    },
    # ── Medjool Date: Graphiola Leaf Spot & Fusarium ──────────────────────
    "MEDJOOL_DATE": {
        RISK_LOW:  [(40, 5), (33, 9), (3.2, 1.5), (0.1, 0.3), (13, 10)],
        RISK_MED:  [(32, 4), (57, 7), (1.8, 1.0), (2.0, 2.0), (39, 14)],
        RISK_HIGH: [(27, 3), (74, 6), (0.7, 0.6), (7,   4),   (68, 11)],
    },
    # ── Citrus: Brown Rot & Melanose ─────────────────────────────────────
    "CITRUS": {
        RISK_LOW:  [(34, 5), (40, 9), (3.5, 1.5), (0.3, 0.7), (22, 12)],
        RISK_MED:  [(25, 4), (71, 7), (2.2, 1.0), (5.5, 4.0), (56, 13)],
        RISK_HIGH: [(19, 3), (86, 5), (0.9, 0.7), (11,  5),   (81,  9)],
    },
    # ── Cucumber: Powdery & Downy Mildew ─────────────────────────────────
    "CUCUMBER": {
        RISK_LOW:  [(36, 5), (36, 9), (3.2, 1.5), (0.2, 0.5), (18, 12)],
        RISK_MED:  [(27, 4), (73, 6), (2.5, 1.0), (3.5, 3.0), (50, 13)],
        RISK_HIGH: [(21, 3), (87, 4), (0.8, 0.7), (8,   4),   (81,  9)],
    },
    # ── Eggplant: Phytophthora Blight & Verticillium ─────────────────────
    "EGGPLANT": {
        RISK_LOW:  [(32, 5), (40, 9), (3.2, 1.5), (0.3, 0.7), (20, 12)],
        RISK_MED:  [(27, 4), (69, 7), (2.0, 1.0), (4.0, 3.0), (52, 14)],
        RISK_HIGH: [(28, 3), (80, 5), (0.8, 0.7), (8,   4),   (75, 10)],
    },
}

# 334 + 333 + 333 = 1,000 per crop → 6,000 total
_COUNTS = {RISK_LOW: 334, RISK_MED: 333, RISK_HIGH: 333}


# ─── Data generation ──────────────────────────────────────────────────────────

def generate_synthetic_data() -> tuple:
    """Return (X, y) where X has 6 columns and y has integer class labels."""
    rng = np.random.default_rng(42)
    X_parts, y_parts = [], []

    for crop, profiles in PROFILES.items():
        crop_enc = CROP_ENC[crop]
        for risk_level, feature_params in profiles.items():
            n = _COUNTS[risk_level]

            weather_feats = np.column_stack([
                rng.normal(mean, std, n) for mean, std in feature_params
            ])

            # Clip to physically plausible ranges
            weather_feats[:, 0] = np.clip(weather_feats[:, 0],  0, 55)   # temperature_c
            weather_feats[:, 1] = np.clip(weather_feats[:, 1], 10, 100)   # humidity_pct
            weather_feats[:, 2] = np.clip(weather_feats[:, 2],  0, 20)    # wind_speed_mps
            weather_feats[:, 3] = np.clip(weather_feats[:, 3],  0, 80)    # rainfall_mm
            weather_feats[:, 4] = np.clip(weather_feats[:, 4],  0, 100)   # cloud_pct

            crop_col = np.full((n, 1), float(crop_enc))
            X_parts.append(np.hstack([weather_feats, crop_col]))
            y_parts.extend([risk_level] * n)

    return np.vstack(X_parts), np.array(y_parts)


# ─── Training entry point ─────────────────────────────────────────────────────

def train_and_save() -> None:
    print("Generating synthetic dataset…")
    X, y = generate_synthetic_data()
    print(f"  Dataset shape : {X.shape[0]} rows × {X.shape[1]} features")
    print(f"  Class balance : low={sum(y==0)}, medium={sum(y==1)}, high={sum(y==2)}")

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.20, random_state=42, stratify=y
    )

    scaler = StandardScaler()
    X_train_s = scaler.fit_transform(X_train)
    X_test_s  = scaler.transform(X_test)

    print("\nTraining RandomForestClassifier (200 trees)…")
    clf = RandomForestClassifier(
        n_estimators=200,
        max_depth=14,
        min_samples_leaf=4,
        class_weight="balanced",
        random_state=42,
        n_jobs=-1,
    )
    clf.fit(X_train_s, y_train)

    train_acc = clf.score(X_train_s, y_train)
    test_acc  = clf.score(X_test_s,  y_test)

    print(f"\nTraining Accuracy : {train_acc:.4f}")
    print(f"Testing  Accuracy : {test_acc:.4f}")
    print(f"Overfitting Gap   : {train_acc - test_acc:.4f}")

    y_pred = clf.predict(X_test_s)
    print("\nClassification Report (test set):")
    print(classification_report(y_test, y_pred, target_names=["low", "medium", "high"]))

    os.makedirs(MODELS_DIR, exist_ok=True)
    joblib.dump(clf, MODEL_PATH)
    joblib.dump(scaler, SCALER_PATH)

    print(f"Model  saved → {MODEL_PATH}")
    print(f"Scaler saved → {SCALER_PATH}")


if __name__ == "__main__":
    train_and_save()
