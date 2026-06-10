from typing import List
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from sqlalchemy.orm import Session
from sqlalchemy import text
from pydantic import BaseModel

from app.database import get_db
from app.schemas.farm import FarmCreate, FarmUpdate, FarmResponse
from app.schemas.crop import CropCreate, CropUpdate, CropResponse
from app.models.user import User
from app.models.farm import Farm
from app.models.crop import FarmCrop
from app.services.farm_service import FarmService
from app.services import crop_service
from app.api.deps import get_current_user
from app.api.admin import log_to_admin, register_irrigation_session, deregister_irrigation_session
from app.services.agent_service import auto_close_valves_worker

# Create a single, clean master router
router = APIRouter()

# Pydantic schema for direct farmer valve control
class IngestIrrigationToggle(BaseModel):
    farm_id: str          # UUID of the farm (preferred; unambiguous)
    farm_name: str = ""   # kept for telemetry/logging only
    target_state: bool    # True to open valves, False to shut them
    duration_minutes: int = 15


def _crop_response(crop: FarmCrop) -> CropResponse:
    """Build CropResponse and populate computed kc_effective / kc_source."""
    kc, kc_src = crop_service.get_kc(
        crop_type=crop.crop_type,
        crop_stage=crop.crop_stage,
        override=crop.kc_value_override,
    )
    resp = CropResponse.model_validate(crop)
    return resp.model_copy(update={"kc_effective": round(kc, 4), "kc_source": kc_src})


# ─── CORE FARM MANAGEMENT ENDPOINTS ──────────────────────────────────────────

@router.get("", response_model=List[FarmResponse])
def list_farms(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List all farms for the current user."""
    farms = FarmService.get_user_farms(db, str(current_user.id))
    return [FarmResponse.model_validate(farm) for farm in farms]


@router.post("", response_model=FarmResponse, status_code=status.HTTP_201_CREATED)
def create_farm(
    farm_data: FarmCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Create a new farm."""
    farm = FarmService.create_farm(db, str(current_user.id), farm_data)
    return FarmResponse.model_validate(farm)


@router.get("/{farm_id}", response_model=FarmResponse)
def get_farm(
    farm_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get a specific farm."""
    farm = FarmService.get_farm_by_id(db, farm_id)
    FarmService.check_ownership(farm, str(current_user.id))
    return FarmResponse.model_validate(farm)


@router.patch("/{farm_id}", response_model=FarmResponse)
def update_farm(
    farm_id: str,
    farm_data: FarmUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Update a farm."""
    farm = FarmService.get_farm_by_id(db, farm_id)
    FarmService.check_ownership(farm, str(current_user.id))
    updated_farm = FarmService.update_farm(db, farm, farm_data)
    return FarmResponse.model_validate(updated_farm)


@router.delete("/{farm_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_farm(
    farm_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Delete a farm."""
    farm = FarmService.get_farm_by_id(db, farm_id)
    FarmService.check_ownership(farm, str(current_user.id))
    FarmService.delete_farm(db, farm)


# ─── LIVE IRRIGATION STATUS (farmer-accessible) ───────────────────────────────

@router.get("/{farm_id}/irrigation-status")
def get_farm_irrigation_status(
    farm_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Returns real-time irrigation status for a single farm.

    Combines the DB valve flag (source of truth) with the in-process session
    tracker so the farmer's dashboard can display a live countdown without
    needing admin credentials.
    """
    farm = FarmService.get_farm_by_id(db, farm_id)
    FarmService.check_ownership(farm, str(current_user.id))

    row = db.execute(
        text("SELECT irrigation_status FROM farms WHERE id = CAST(:fid AS uuid)"),
        {"fid": farm_id},
    ).fetchone()
    is_irrigating = bool(row[0]) if row else False

    if not is_irrigating:
        return {"is_irrigating": False, "time_left_seconds": 0, "water_left_liters": 0}

    from app.api.admin import _active_sessions, _irrigation_lock
    from datetime import datetime

    with _irrigation_lock:
        session = _active_sessions.get(farm_id)

    if session is None:
        # Valve is open but no timer tracked (e.g. server restarted mid-cycle)
        return {"is_irrigating": True, "time_left_seconds": None, "water_left_liters": None,
                "total_duration_seconds": None, "flow_rate_lpm": 50}

    now = datetime.utcnow()
    time_left = max(0, int((session.end_time - now).total_seconds()))
    water_left = max(0, int((time_left / 60) * session.flow_rate_lpm))

    return {
        "is_irrigating":          True,
        "time_left_seconds":      time_left,
        "total_duration_seconds": session.total_duration_seconds,
        "water_left_liters":      water_left,
        "flow_rate_lpm":          session.flow_rate_lpm,
    }


# ─── CROP PROFILE SUB-ROUTING ENDPOINTS ──────────────────────────────────────

@router.get("/{farm_id}/crop", response_model=CropResponse)
def get_farm_crop(
    farm_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get the active crop configuration for a farm (includes derived kc_effective)."""
    farm = FarmService.get_farm_by_id(db, farm_id)
    FarmService.check_ownership(farm, str(current_user.id))
    crop = FarmService.get_farm_crop(db, farm_id)
    if not crop:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No crop configuration found for this farm",
        )
    return _crop_response(crop)


@router.post("/{farm_id}/crop", response_model=CropResponse, status_code=status.HTTP_201_CREATED)
def create_farm_crop(
    farm_id: str,
    crop_data: CropCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Create (or replace) the crop configuration for a farm."""
    farm = FarmService.get_farm_by_id(db, farm_id)
    FarmService.check_ownership(farm, str(current_user.id))
    crop = FarmService.create_crop(db, farm_id, crop_data)
    return _crop_response(crop)


@router.patch("/{farm_id}/crop", response_model=CropResponse)
def update_farm_crop(
    farm_id: str,
    crop_data: CropUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Update the active crop configuration for a farm."""
    farm = FarmService.get_farm_by_id(db, farm_id)
    FarmService.check_ownership(farm, str(current_user.id))
    crop = FarmService.get_farm_crop(db, farm_id)
    if not crop:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No crop configuration found for this farm",
        )
    updated_crop = FarmService.update_crop(db, crop, crop_data)
    return _crop_response(updated_crop)


# ─── AUTONOMOUS VALVE DIRECT TOGGLE ROUTE ───────────────────────────────────

@router.post("/toggle-irrigation")
async def farmer_direct_irrigation(
    payload: IngestIrrigationToggle,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Allows direct farmer execution of hardware valves with ownership verification."""
    try:
        # Resolve farm by UUID and verify ownership
        farm = FarmService.get_farm_by_id(db, payload.farm_id)
        FarmService.check_ownership(farm, str(current_user.id))

        farm_id_str   = str(farm.id)
        farm_name_str = farm.name
        state_str     = "true" if payload.target_state else "false"
        log_action    = "OPENED VALVES 💧" if payload.target_state else "SHUT VALVES 💤"

        db.execute(
            text("UPDATE farms SET irrigation_status = :state WHERE id = CAST(:fid AS uuid)"),
            {"state": payload.target_state, "fid": farm_id_str},
        )
        db.commit()

        await log_to_admin(
            f"🧑‍🌾 Farmer directly {log_action} for farm '{farm_name_str}' (No approval required)",
            "LOG",
        )

        if payload.target_state:
            duration_seconds = payload.duration_minutes * 60
            background_tasks.add_task(
                auto_close_valves_worker, farm_id_str, farm_name_str, duration_seconds
            )
            # Calculate real flow rate from latest irrigation recommendation
            flow_rate_lpm = 50.0
            try:
                from app.models.irrigation import IrrigationRecommendation as _IrrigRec
                from app.services.irrigation_service import IrrigationService as _IS
                latest = (
                    db.query(_IrrigRec)
                    .filter(_IrrigRec.farm_id == farm.id)
                    .order_by(_IrrigRec.created_at.desc())
                    .first()
                )
                if latest and latest.net_irrigation_mm and latest.net_irrigation_mm > 0 and farm.area_dunum:
                    eff       = _IS.get_irrigation_efficiency(farm.irrigation_method)
                    gross_mm  = latest.net_irrigation_mm / eff
                    total_L   = gross_mm * farm.area_dunum
                    dur_min   = payload.duration_minutes or _IS.estimate_duration_minutes(gross_mm, farm.irrigation_method)
                    if dur_min > 0:
                        flow_rate_lpm = round(total_L / dur_min, 1)
            except Exception:
                pass
            register_irrigation_session(farm_id_str, farm_name_str, duration_seconds, flow_rate_lpm)
        else:
            deregister_irrigation_session(farm_id_str)

        return {
            "status": "success",
            "current_state": payload.target_state,
            "auto_shutoff_minutes": payload.duration_minutes if payload.target_state else None,
            "message": f"Valves successfully updated for {farm_name_str}.",
        }

    except HTTPException:
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Failed to communicate with valve hardware: {str(e)}")