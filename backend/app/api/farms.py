from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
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
from app.api.admin import log_to_admin 

# Create a single, clean master router
router = APIRouter()

# Pydantic schema for direct farmer valve control
class IngestIrrigationToggle(BaseModel):
    farm_name: str
    target_state: bool  # True to open valves, False to shut them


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
async def farmer_direct_irrigation(payload: IngestIrrigationToggle, db: Session = Depends(get_db)):
    """Allows direct farmer execution of hardware valves bypassing admin gates."""
    try:
        state_str = "true" if payload.target_state else "false"
        log_action = "OPENED VALVES 💧" if payload.target_state else "SHUT VALVES 💤"
        
        result = db.execute(
            text(f"UPDATE farms SET is_irrigating = {state_str} WHERE name = :farm_name"),
            {"farm_name": payload.farm_name}
        )
        db.commit()
        
        await log_to_admin(
            f"🧑‍🌾 Farmer directly {log_action} for farm context: '{payload.farm_name}' (No approval required)", 
            "LOG"
        )
        
        return {
            "status": "success",
            "current_state": payload.target_state,
            "message": f"Valves successfully updated for {payload.farm_name}."
        }
        
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Failed to communicate with valve hardware: {str(e)}")