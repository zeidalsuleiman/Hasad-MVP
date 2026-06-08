"""
Tool functions for the HASAD AI Agent (Groq native function-calling).

These tools are the "hands" of the agent — they let the LLM read live farm
sensor data and invoke the trained Random Forest model without hallucinating
values.

Each function accepts plain Python kwargs (matching the Groq tool schema)
and returns a JSON string.  No LangChain dependency required.
"""

import json
import logging
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import UUID

logger = logging.getLogger(__name__)


# ─── Internal DB session helper ───────────────────────────────────────────────

def _open_session():
    """Return a plain (non-generator) SQLAlchemy session for tool use."""
    from app.database import _get_session_maker
    return _get_session_maker()()


# ─── Tool 1: Predict Disease Risk ─────────────────────────────────────────────

# Jordan semi-arid climate safe defaults used when a parameter is not supplied.
_DEFAULT_TEMP          = 25.0   # °C  — warm but not extreme
_DEFAULT_HUMIDITY      = 55.0   # %   — moderate
_DEFAULT_SOIL_MOISTURE = 40.0   # %   — slightly dry


def predict_disease_risk(
    temp: float = None,
    humidity: float = None,
    soil_moisture: float = None,
) -> str:
    """Run the Random Forest model; return JSON {risk_level, risk_score, factors, model}.

    All parameters are optional.  Missing values fall back to Jordan semi-arid defaults
    so the tool can be called for what-if scenarios with only a subset of inputs.
    """
    from app.ml.model_utils import RiskModelPredictor

    t  = float(temp)          if temp          is not None else _DEFAULT_TEMP
    h  = float(humidity)      if humidity      is not None else _DEFAULT_HUMIDITY
    sm = float(soil_moisture) if soil_moisture is not None else _DEFAULT_SOIL_MOISTURE

    synthetic_weather = SimpleNamespace(
        temperature_c=t,
        humidity_pct=h,
        wind_speed_mps=1.5,    # neutral default
        rainfall_mm=sm / 10,   # proxy: 100 % moisture ≈ 10 mm equivalent
        cloud_pct=50.0,        # neutral default
    )

    try:
        result = RiskModelPredictor.predict_risk(synthetic_weather, crop_type="TOMATO")
        # Tell the agent which values were user-supplied vs defaulted
        result["inputs_used"] = {
            "temp":          t,  "temp_defaulted":          temp is None,
            "humidity":      h,  "humidity_defaulted":      humidity is None,
            "soil_moisture": sm, "soil_moisture_defaulted": soil_moisture is None,
        }
        return json.dumps(result)
    except Exception as exc:
        logger.error("predict_disease_risk failed: %s", exc)
        return json.dumps({"error": str(exc)})


# ─── Tool 2: List User Farms ─────────────────────────────────────────────────

def list_user_farms(user_id: str) -> str:
    """Return all farms owned by a user as JSON {farms: [...], count: int}."""
    db = _open_session()
    try:
        try:
            user_uuid = UUID(str(user_id).strip())
        except ValueError:
            return json.dumps({"error": f"Invalid user_id format: '{user_id}'."})

        from app.models.farm import Farm
        from app.models.crop import FarmCrop

        farms = db.query(Farm).filter(Farm.user_id == user_uuid).all()

        result = []
        for farm in farms:
            active_crop = (
                db.query(FarmCrop)
                .filter(FarmCrop.farm_id == farm.id, FarmCrop.is_active.is_(True))
                .first()
            )
            result.append({
                "farm_id":     str(farm.id),
                "name":        farm.name,
                "soil_type":   farm.soil_type,
                "location":    {"latitude": farm.latitude, "longitude": farm.longitude},
                "active_crop": active_crop.crop_type if active_crop else None,
            })

        return json.dumps({"farms": result, "count": len(result)}, default=str)

    except Exception as exc:
        logger.error("list_user_farms failed for user %s: %s", user_id, exc)
        return json.dumps({"error": str(exc)})
    finally:
        db.close()


# ─── Tool 3: Fetch Latest Sensor Data ────────────────────────────────────────

def fetch_latest_sensor_data(farm_id: str) -> str:
    """Fetch latest weather log + crop config for a farm; return JSON."""
    db = _open_session()
    try:
        # ── Validate UUID ─────────────────────────────────────────────────
        try:
            farm_uuid = UUID(str(farm_id).strip())
        except ValueError:
            return json.dumps({"error": f"Invalid farm_id format: '{farm_id}'. Expected a UUID string."})

        # ── Load farm ─────────────────────────────────────────────────────
        from app.models.farm import Farm
        farm = db.query(Farm).filter(Farm.id == farm_uuid).first()
        if not farm:
            return json.dumps({"error": f"Farm '{farm_id}' not found."})

        # ── Latest weather logs (matches augmented training data columns) ──
        from app.models.weather import WeatherLog
        logs = (
            db.query(WeatherLog)
            .filter(WeatherLog.farm_id == farm_uuid)
            .order_by(WeatherLog.observed_at.desc())
            .limit(6000)
            .all()
        )

        if not logs:
            return json.dumps({
                "error": f"No sensor data found for farm '{farm_id}'. "
                         "Weather has not been fetched yet for this farm."
            })

        latest = logs[0]

        # ── Active crop configuration ─────────────────────────────────────
        from app.models.crop import FarmCrop
        active_crop = (
            db.query(FarmCrop)
            .filter(FarmCrop.farm_id == farm_uuid, FarmCrop.is_active.is_(True))
            .first()
        )

        crop_info = None
        if active_crop:
            crop_info = {
                "crop_type":  active_crop.crop_type,
                "crop_stage": active_crop.crop_stage,
            }

        payload = {
            "farm_id":   str(farm.id),
            "farm_name": farm.name,
            "latest_reading": {
                "observed_at":           latest.observed_at.isoformat() if latest.observed_at else None,
                "temperature_c":         latest.temperature_c,
                "humidity_pct":          latest.humidity_pct,
                "wind_speed_mps":        latest.wind_speed_mps,
                "rainfall_mm":           latest.rainfall_mm,
                "cloud_pct":             latest.cloud_pct,
                "dew_point_c":           latest.dew_point_c,
                "pressure_hpa":          latest.pressure_hpa,
                "weather_description":   latest.weather_description,
            },
            "recent_readings_count": len(logs),
            "crop": crop_info,
            "location": {
                "latitude":  farm.latitude,
                "longitude": farm.longitude,
                "soil_type": farm.soil_type,
            },
        }

        return json.dumps(payload, default=str)

    except Exception as exc:
        logger.error("fetch_latest_sensor_data failed for farm %s: %s", farm_id, exc)
        return json.dumps({"error": str(exc)})
    finally:
        db.close()


# ─── Tool 4: Toggle Irrigation System ────────────────────────────────────────

def toggle_irrigation_system(farm_id: str, command: str) -> str:
    """Set irrigation_status on a farm.

    command must be 'START' or 'STOP'.
    Returns a human-readable confirmation that includes the farm name.
    MUST only be called after the user has explicitly given consent.
    """
    db = _open_session()
    try:
        try:
            farm_uuid = UUID(str(farm_id).strip())
        except ValueError:
            return json.dumps({"error": f"Invalid farm_id format: '{farm_id}'."})

        cmd = str(command).strip().upper()
        if cmd not in ("START", "STOP"):
            return json.dumps({"error": f"Invalid command '{command}'. Must be 'START' or 'STOP'."})

        from app.models.farm import Farm
        farm = db.query(Farm).filter(Farm.id == farm_uuid).first()
        if not farm:
            return json.dumps({"error": f"Farm '{farm_id}' not found."})

        farm.irrigation_status = (cmd == "START")
        db.commit()

        timestamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
        logger.info("[SYSTEM ACTION]: Irrigation triggered for Farm ID %s at %s", farm_id, timestamp)

        action = "Started" if cmd == "START" else "Stopped"
        return json.dumps({
            "success": True,
            "farm_id": str(farm.id),
            "farm_name": farm.name,
            "irrigation_status": farm.irrigation_status,
            "message": f"Irrigation system for {farm.name} has been successfully {action}.",
        })

    except Exception as exc:
        db.rollback()
        logger.error("toggle_irrigation_system failed for farm %s: %s", farm_id, exc)
        return json.dumps({"error": str(exc)})
    finally:
        db.close()
