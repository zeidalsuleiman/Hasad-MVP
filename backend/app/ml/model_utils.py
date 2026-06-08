"""
ML model utilities for HASAD disease risk prediction.

─── Reversibility Toggle ────────────────────────────────────────────────────
Set USE_ML_MODEL = False to disable the Random Forest and fall back to the
rule-based engine in disease_service.py instantly, without any restart.
──────────────────────────────────────────────────────────────────────────────
"""

import os
import logging
import numpy as np

logger = logging.getLogger(__name__)

# ─── Master toggle ────────────────────────────────────────────────────────────
USE_ML_MODEL: bool = True

# ─── Paths ────────────────────────────────────────────────────────────────────
_MODELS_DIR  = os.path.join(os.path.dirname(__file__), "models")
_MODEL_PATH  = os.path.join(_MODELS_DIR, "risk_model.joblib")
_SCALER_PATH = os.path.join(_MODELS_DIR, "scaler.joblib")

# ─── Feature metadata ─────────────────────────────────────────────────────────
# Must match the column order used in train_risk_model.py.
FEATURE_NAMES = [
    "temperature_c",
    "humidity_pct",
    "wind_speed_mps",
    "rainfall_mm",
    "cloud_pct",
]

# ML training crops (must match CROPS list in train_risk_model.py)
# Order defines integer encoding: TOMATO=0, OLIVE=1, MEDJOOL_DATE=2, CITRUS=3, CUCUMBER=4, EGGPLANT=5
_TRAIN_CROPS = ["TOMATO", "OLIVE", "MEDJOOL_DATE", "CITRUS", "CUCUMBER", "EGGPLANT"]
_CROP_ENC    = {c: i for i, c in enumerate(_TRAIN_CROPS)}

# Canonical crop map — only the 6 supported Jordanian crops.
_CROP_ALIAS: dict[str, str] = {
    "TOMATO":       "TOMATO",
    "OLIVE":        "OLIVE",
    "MEDJOOL_DATE": "MEDJOOL_DATE",
    "CITRUS":       "CITRUS",
    "CUCUMBER":     "CUCUMBER",
    "EGGPLANT":     "EGGPLANT",
}

# Risk label map (must match RISK_LOW/MED/HIGH in train_risk_model.py)
_RISK_LABELS = {0: "low", 1: "medium", 2: "high"}

# Approximate risk score midpoints for each class (used to produce a
# continuous 0-100 score from a discrete prediction)
_CLASS_SCORE = {0: 16.0, 1: 50.0, 2: 84.0}


# ─── Human-readable factor generation ────────────────────────────────────────

def _build_factors(temperature_c: float, humidity_pct: float,
                   wind_speed_mps: float, rainfall_mm: float,
                   cloud_pct: float) -> list[str]:
    """
    Translate raw feature values into plain-English risk factor statements.
    Returns up to 4 relevant factors sorted by severity.
    """
    factors: list[tuple[int, str]] = []  # (priority, text)

    if humidity_pct > 80:
        factors.append((1, f"High humidity ({humidity_pct:.0f}%) promotes fungal spore germination"))
    elif humidity_pct > 65:
        factors.append((2, f"Moderate humidity ({humidity_pct:.0f}%) creates conducive conditions"))

    if rainfall_mm > 8:
        factors.append((1, f"Heavy rainfall ({rainfall_mm:.1f} mm) saturates plant surfaces"))
    elif rainfall_mm > 3:
        factors.append((2, f"Recent rainfall ({rainfall_mm:.1f} mm) increases surface moisture"))

    if 15 <= temperature_c <= 25:
        factors.append((1, f"Temperature ({temperature_c:.1f} °C) is in the optimal fungal growth range"))
    elif temperature_c > 32:
        factors.append((3, f"High temperature ({temperature_c:.1f} °C) stresses the crop"))

    if wind_speed_mps < 1.5:
        factors.append((2, f"Low wind speed ({wind_speed_mps:.1f} m/s) reduces spore dispersal"))

    if cloud_pct > 70:
        factors.append((3, f"Heavy cloud cover ({cloud_pct:.0f}%) maintains humid microclimate"))

    if not factors:
        factors.append((3, "Current weather conditions are within normal safe bounds"))

    factors.sort(key=lambda t: t[0])
    return [text for _, text in factors[:4]]


# ─── Singleton predictor ──────────────────────────────────────────────────────

class RiskModelPredictor:
    """
    Lazy-loading singleton wrapper around the trained Random Forest.

    Usage:
        result = RiskModelPredictor.predict_risk(weather_log, crop_type_str)

    Returns a dict with keys:
        risk_level : str   — "low" | "medium" | "high"
        risk_score : float — 0-100 continuous score
        factors    : list[str] — human-readable contributing factors
        model      : str   — "rf-v1" (for audit trail)
    """

    _model  = None
    _scaler = None
    _loaded = False

    @classmethod
    def _load(cls) -> None:
        """Load model and scaler from disk (raises on failure)."""
        if cls._loaded:
            return
        if not os.path.exists(_MODEL_PATH):
            raise FileNotFoundError(
                f"risk_model.joblib not found at {_MODEL_PATH}. "
                "Run: python -m app.ml.train_risk_model"
            )
        if not os.path.exists(_SCALER_PATH):
            raise FileNotFoundError(
                f"scaler.joblib not found at {_SCALER_PATH}. "
                "Run: python -m app.ml.train_risk_model"
            )
        import joblib
        cls._model  = joblib.load(_MODEL_PATH)
        cls._scaler = joblib.load(_SCALER_PATH)
        cls._loaded = True
        logger.info("Disease risk ML model loaded from %s", _MODEL_PATH)

    @classmethod
    def predict_risk(cls, weather, crop_type: str) -> dict:
        """
        Predict disease risk for a weather observation and crop type.

        Parameters
        ----------
        weather   : WeatherLog ORM object (or any object with the feature attrs)
        crop_type : str — e.g. "TOMATO", "OLIVE", "MEDJOOL_DATE"

        Returns
        -------
        dict with keys: risk_level, risk_score, factors, model
        """
        cls._load()

        # ── Extract feature values (default to 0 for NULL weather fields) ──
        temp     = float(weather.temperature_c  or 0)
        humidity = float(weather.humidity_pct   or 0)
        wind     = float(weather.wind_speed_mps or 0)
        rain     = float(weather.rainfall_mm    or 0)
        cloud    = float(weather.cloud_pct      or 0)

        # ── Encode crop ──────────────────────────────────────────────────
        canonical_crop = _CROP_ALIAS.get(crop_type.upper(), "TOMATO")
        crop_enc = float(_CROP_ENC[canonical_crop])

        # ── Build feature vector ─────────────────────────────────────────
        X = np.array([[temp, humidity, wind, rain, cloud, crop_enc]])
        X_scaled = cls._scaler.transform(X)

        # ── Predict class and derive score ───────────────────────────────
        pred_class = int(cls._model.predict(X_scaled)[0])
        proba      = cls._model.predict_proba(X_scaled)[0]

        # Continuous score: weighted average of class midpoints
        risk_score = float(
            proba[0] * _CLASS_SCORE[0] +
            proba[1] * _CLASS_SCORE[1] +
            proba[2] * _CLASS_SCORE[2]
        )
        risk_score = round(min(100.0, max(0.0, risk_score)), 2)

        return {
            "risk_level": _RISK_LABELS[pred_class],
            "risk_score": risk_score,
            "factors":    _build_factors(temp, humidity, wind, rain, cloud),
            "model":      "rf-v1",
        }
