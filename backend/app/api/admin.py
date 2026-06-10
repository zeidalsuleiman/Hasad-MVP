from fastapi import APIRouter, WebSocket, WebSocketDisconnect, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy import text
from app.database import get_db
from app.models.user import User
from app.api.deps import get_current_admin_user
from datetime import datetime, timedelta
from dataclasses import dataclass
import threading
import json
import logging

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin", tags=["admin"])


# ─── WebSocket connection manager ────────────────────────────────────────────

class AdminConnectionManager:
    def __init__(self):
        self.active_connections: list[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)
        logger.info(f"Admin dashboard connected. Active tabs: {len(self.active_connections)}")

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)
        logger.info(f"Admin dashboard disconnected. Active tabs: {len(self.active_connections)}")

    async def broadcast(self, message: dict):
        payload = json.dumps(message)
        dead: list[WebSocket] = []
        for ws in self.active_connections:
            try:
                await ws.send_text(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)


manager = AdminConnectionManager()


@router.websocket("/ws/logs")
async def websocket_endpoint(websocket: WebSocket):
    await manager.connect(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(websocket)


async def log_to_admin(message: str, log_type: str = "LOG"):
    """Broadcast a structured log message to all connected admin dashboards."""
    await manager.broadcast({"type": log_type, "data": message})


# ─── Live irrigation telemetry tracker ───────────────────────────────────────

@dataclass
class _IrrigationSession:
    farm_id: str
    farm_name: str
    end_time: datetime
    total_duration_seconds: int
    flow_rate_lpm: float = 50.0


_irrigation_lock = threading.Lock()
_active_sessions: dict[str, _IrrigationSession] = {}


def register_irrigation_session(
    farm_id: str,
    farm_name: str,
    duration_seconds: int,
    flow_rate_lpm: float = 50.0,
) -> None:
    """Register an active irrigation cycle so the telemetry endpoint can track it."""
    end_time = datetime.utcnow() + timedelta(seconds=duration_seconds)
    with _irrigation_lock:
        _active_sessions[farm_id] = _IrrigationSession(
            farm_id=farm_id,
            farm_name=farm_name,
            end_time=end_time,
            total_duration_seconds=duration_seconds,
            flow_rate_lpm=flow_rate_lpm,
        )
    logger.info(
        "Irrigation session registered — farm='%s', ends_at=%s",
        farm_name, end_time.isoformat(),
    )


def deregister_irrigation_session(farm_id: str) -> None:
    """Remove an irrigation cycle from the telemetry tracker (valve closed)."""
    with _irrigation_lock:
        removed = _active_sessions.pop(farm_id, None)
    if removed:
        logger.info("Irrigation session deregistered — farm='%s'", removed.farm_name)


# ─── Agent approval gateway ───────────────────────────────────────────────────

class ApprovalPayload(BaseModel):
    action: str
    farm_id: str
    approved: bool


@router.post("/approve")
async def process_agent_approval(
    payload: ApprovalPayload,
    db: Session = Depends(get_db),
    _admin: User = Depends(get_current_admin_user),
):
    irrigating = payload.approved
    try:
        db.execute(
            text("UPDATE farms SET is_irrigating = :val WHERE name = :name"),
            {"val": irrigating, "name": payload.farm_id},
        )
        db.commit()
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail="Database write error")

    verb = "APPROVED" if irrigating else "DENIED"
    await log_to_admin(f"Admin {verb} irrigation for farm '{payload.farm_id}'", "LOG")
    status_str = "executed" if irrigating else "denied"
    msg = "Irrigation authorized." if irrigating else "Action rejected."
    return {"status": status_str, "message": msg}


@router.get("/mock-trigger")
async def trigger_mock_card(
    _admin: User = Depends(get_current_admin_user),
):
    await log_to_admin(
        {"action": "Activate Smart Irrigation Valves", "farm_id": "maan"},
        "APPROVAL_REQUIRED",
    )
    return {"message": "Mock card dispatched successfully."}


# ─── Master data endpoint ─────────────────────────────────────────────────────

@router.get("/master-data")
def get_all_system_master_data(
    db: Session = Depends(get_db),
    _admin: User = Depends(get_current_admin_user),
):
    master: dict = {
        "users": [], "farms": [], "crops": [],
        "weather_logs": [], "recommendations": [], "chat_logs": [],
    }

    def row_to_dict(cursor, row) -> dict:
        keys = list(cursor.keys())
        return {keys[i]: row[i] for i in range(len(keys))}

    # 1. USERS
    try:
        res = db.execute(text("SELECT id, full_name, email, role FROM users ORDER BY created_at DESC"))
        for r in res.fetchall():
            d = row_to_dict(res, r)
            email_val = d.get("email") or ""
            master["users"].append({
                "id": str(d["id"]),
                "username": d.get("full_name") or email_val.split("@")[0] or "—",
                "email": email_val or "—",
                "role": d.get("role") or "farmer",
            })
    except Exception as e:
        logger.warning(f"Users fetch failed: {e}")

    # 2. FARMS — join users for owner name + latest irrigation recommendation for ETA calculation
    try:
        res = db.execute(text("""
            SELECT
                f.id,
                f.name,
                f.user_id,
                f.irrigation_status AS is_irrigating,
                f.area_dunum,
                COALESCE(u.full_name, split_part(u.email, '@', 1)) AS owner_username,
                ir.net_irrigation_mm AS latest_net_mm
            FROM farms f
            JOIN users u ON f.user_id = u.id
            LEFT JOIN LATERAL (
                SELECT net_irrigation_mm
                FROM irrigation_recommendations
                WHERE farm_id = f.id
                ORDER BY id DESC
                LIMIT 1
            ) ir ON true
            ORDER BY f.created_at DESC
        """))
        for r in res.fetchall():
            d = row_to_dict(res, r)
            net_mm = d.get("latest_net_mm")
            master["farms"].append({
                "id": str(d["id"]),
                "name": d.get("name") or "—",
                "owner_username": d.get("owner_username") or "—",
                "is_irrigating": bool(d.get("is_irrigating")),
                "area_dunum": float(d["area_dunum"]) if d.get("area_dunum") is not None else None,
                "latest_net_mm": float(net_mm) if net_mm is not None else None,
            })
    except Exception as e:
        logger.warning(f"Farms fetch failed: {e}")

    # 3. CROPS — join farms to resolve human-readable farm name
    try:
        res = db.execute(text("""
            SELECT
                fc.id,
                fc.farm_id,
                fc.crop_type,
                fc.planting_date,
                f.name AS farm_name
            FROM farm_crops fc
            JOIN farms f ON fc.farm_id = f.id
            ORDER BY fc.id DESC
        """))
        for r in res.fetchall():
            d = row_to_dict(res, r)
            master["crops"].append({
                "id": str(d["id"]),
                "farm_name": d.get("farm_name") or "—",
                "crop_type": d.get("crop_type") or "—",
                "planting_date": str(d.get("planting_date") or "—"),
            })
    except Exception as e:
        logger.warning(f"Crops fetch failed: {e}")

    # 4. WEATHER LOGS — use exact column names from the weather_logs schema
    try:
        res = db.execute(text(
            "SELECT id, temperature_c, humidity_pct, observed_at FROM weather_logs ORDER BY id DESC LIMIT 20"
        ))
        for r in res.fetchall():
            d = row_to_dict(res, r)
            temp = d.get("temperature_c")
            humidity = d.get("humidity_pct")
            master["weather_logs"].append({
                "id": str(d["id"]),
                "temperature": round(temp, 1) if temp is not None else "—",
                "humidity": round(humidity, 1) if humidity is not None else "—",
                "created_at": str(d.get("observed_at") or "—"),
            })
    except Exception as e:
        logger.warning(f"Weather logs fetch failed: {e}")

    # 5. RECOMMENDATIONS
    try:
        res = db.execute(text(
            "SELECT id, farm_id, net_irrigation_mm, recommendation_text, created_at "
            "FROM irrigation_recommendations ORDER BY id DESC LIMIT 20"
        ))
        for r in res.fetchall():
            d = row_to_dict(res, r)
            net_mm = d.get("net_irrigation_mm")
            text_val = d.get("recommendation_text") or (f"Apply {round(net_mm, 1)} mm" if net_mm is not None else "—")
            master["recommendations"].append({
                "id": str(d["id"]),
                "farm_id": str(d.get("farm_id") or "—"),
                "text": text_val,
                "created_at": str(d.get("created_at") or "—"),
            })
    except Exception as e:
        logger.warning(f"Recommendations fetch failed: {e}")

    # 6. CHAT LOGS — via chat_messages joined to chat_sessions for user context
    try:
        res = db.execute(text("""
            SELECT
                cm.id,
                cs.user_id,
                cm.role,
                cm.content,
                cm.created_at
            FROM chat_messages cm
            JOIN chat_sessions cs ON cm.session_id = cs.id
            ORDER BY cm.created_at DESC
            LIMIT 20
        """))
        for r in res.fetchall():
            d = row_to_dict(res, r)
            content = d.get("content") or ""
            role = d.get("role") or "user"
            master["chat_logs"].append({
                "id": str(d["id"]),
                "user_id": str(d.get("user_id") or "—"),
                "message": content if role == "user" else "—",
                "response": content if role == "assistant" else "—",
                "role": role,
                "created_at": str(d.get("created_at") or "—"),
            })
    except Exception as e:
        logger.warning(f"Chat logs fetch failed: {e}")

    return master


# ─── AI/ML Analytics summary ─────────────────────────────────────────────────

@router.get("/analytics")
def get_platform_analytics(
    db: Session = Depends(get_db),
    _admin: User = Depends(get_current_admin_user),
):
    """
    Returns aggregated KPI metrics across the platform for the admin analytics panel.
    Each section is isolated in its own try/except so a missing table never
    brings down the whole response.
    """
    analytics: dict = {}

    # ── 1. Platform overview counts ──
    try:
        r = db.execute(text("""
            SELECT
                (SELECT COUNT(*)              FROM users)                               AS total_users,
                (SELECT COUNT(*)              FROM users  WHERE role = 'admin')         AS admin_count,
                (SELECT COUNT(*)              FROM users  WHERE is_verified = true)     AS verified_users,
                (SELECT COUNT(*)              FROM farms)                               AS total_farms,
                (SELECT COUNT(*)              FROM farms  WHERE irrigation_status = true) AS active_irrigations,
                (SELECT COUNT(*)              FROM chat_sessions)                       AS total_ai_sessions
        """)).fetchone()
        analytics["overview"] = {
            "total_users":         int(r[0] or 0),
            "admin_count":         int(r[1] or 0),
            "verified_users":      int(r[2] or 0),
            "total_farms":         int(r[3] or 0),
            "active_irrigations":  int(r[4] or 0),
            "total_ai_sessions":   int(r[5] or 0),
        }
    except Exception as e:
        logger.warning(f"Analytics overview failed: {e}")
        analytics["overview"] = {}

    # ── 2. Irrigation engine KPIs ──
    try:
        r = db.execute(text("""
            SELECT
                COUNT(*)                   AS total_recommendations,
                AVG(et0)                   AS avg_et0,
                AVG(net_irrigation_mm)     AS avg_net_irrigation,
                SUM(net_irrigation_mm)     AS total_water_applied,
                AVG(kc)                    AS avg_kc
            FROM irrigation_recommendations
        """)).fetchone()
        analytics["irrigation"] = {
            "total_recommendations": int(r[0] or 0),
            "avg_et0":               round(float(r[1]), 2) if r[1] is not None else None,
            "avg_net_irrigation_mm": round(float(r[2]), 1) if r[2] is not None else None,
            "total_water_applied_mm":round(float(r[3]), 0) if r[3] is not None else None,
            "avg_kc":                round(float(r[4]), 3) if r[4] is not None else None,
        }
    except Exception as e:
        logger.warning(f"Analytics irrigation failed: {e}")
        analytics["irrigation"] = {}

    # ── 3. ML disease engine KPIs ──
    try:
        r = db.execute(text("""
            SELECT
                COUNT(*)                                                           AS total_assessments,
                COUNT(CASE WHEN risk_level = 'high'   THEN 1 END)                 AS high_risk_count,
                COUNT(CASE WHEN risk_level = 'medium' THEN 1 END)                 AS medium_risk_count,
                COUNT(CASE WHEN risk_level = 'low'    THEN 1 END)                 AS low_risk_count,
                AVG(risk_score)                                                    AS avg_risk_score
            FROM disease_risk_assessments
        """)).fetchone()
        analytics["disease"] = {
            "total_assessments":  int(r[0] or 0),
            "high_risk_count":    int(r[1] or 0),
            "medium_risk_count":  int(r[2] or 0),
            "low_risk_count":     int(r[3] or 0),
            "avg_risk_score":     round(float(r[4]), 1) if r[4] is not None else None,
        }
    except Exception as e:
        logger.warning(f"Analytics disease failed: {e}")
        analytics["disease"] = {}

    # ── 4. AI assistant usage ──
    try:
        r = db.execute(text("""
            SELECT
                COUNT(*)                                                   AS total_messages,
                COUNT(CASE WHEN role = 'assistant' THEN 1 END)             AS ai_responses,
                COUNT(CASE WHEN role = 'user'      THEN 1 END)             AS user_prompts
            FROM chat_messages
        """)).fetchone()
        analytics["assistant"] = {
            "total_messages":  int(r[0] or 0),
            "ai_responses":    int(r[1] or 0),
            "user_prompts":    int(r[2] or 0),
        }
    except Exception as e:
        logger.warning(f"Analytics assistant failed: {e}")
        analytics["assistant"] = {}

    return analytics


# ─── Cascading user deletion ──────────────────────────────────────────────────

@router.delete("/users/{user_id}", status_code=status.HTTP_200_OK)
async def delete_system_user(
    user_id: str,
    db: Session = Depends(get_db),
    _admin: User = Depends(get_current_admin_user),
):
    logger.info(f"Admin initiated cascade purge for user_id={user_id}")

    try:
        # 1. Collect farm IDs owned by this user
        farm_rows = db.execute(
            text("SELECT id FROM farms WHERE user_id = :uid"),
            {"uid": user_id},
        ).fetchall()
        farm_ids = [str(r[0]) for r in farm_rows]

        # 2. For each farm delete all dependent records
        for fid in farm_ids:
            db.execute(text("DELETE FROM disease_risk_assessments WHERE farm_id = :fid"), {"fid": fid})
            db.execute(text("DELETE FROM irrigation_recommendations WHERE farm_id = :fid"), {"fid": fid})
            db.execute(text("DELETE FROM weather_logs WHERE farm_id = :fid"), {"fid": fid})
            db.execute(text("DELETE FROM farm_crops WHERE farm_id = :fid"), {"fid": fid})

        # 3. Delete the farm rows themselves
        if farm_ids:
            db.execute(text("DELETE FROM farms WHERE user_id = :uid"), {"uid": user_id})

        # 4. Delete chat messages via sessions (chat_messages.session_id → chat_sessions.user_id)
        session_rows = db.execute(
            text("SELECT id FROM chat_sessions WHERE user_id = :uid"),
            {"uid": user_id},
        ).fetchall()
        session_ids = [str(r[0]) for r in session_rows]
        for sid in session_ids:
            db.execute(text("DELETE FROM chat_messages WHERE session_id = :sid"), {"sid": sid})
        if session_ids:
            db.execute(text("DELETE FROM chat_sessions WHERE user_id = :uid"), {"uid": user_id})

        # 5. Delete the user record
        result = db.execute(
            text("DELETE FROM users WHERE id = :uid"), {"uid": user_id}
        )
        if result.rowcount == 0:
            db.rollback()
            raise HTTPException(status_code=404, detail="User not found")

        db.commit()

    except HTTPException:
        raise
    except Exception as e:
        db.rollback()
        logger.error(f"Cascade delete failed for user {user_id}: {e}")
        raise HTTPException(status_code=500, detail=f"Database error during deletion: {str(e)}")

    await log_to_admin(f"User {user_id} and all linked data permanently purged by admin.", "LOG")
    return {"status": "success", "message": "User and all linked records permanently removed."}


# ─── Live irrigation telemetry endpoint ──────────────────────────────────────

@router.get("/irrigation/telemetry")
def get_irrigation_telemetry(
    db: Session = Depends(get_db),
    _admin: User = Depends(get_current_admin_user),
):
    """
    Returns all currently-active irrigation cycles with owner attribution.

    Primary source: the in-process session registry (_active_sessions).
    Fallback: any farm with irrigation_status = true in the DB that is NOT in
    the registry is included with timer_available = false.
    """
    # Pre-fetch all currently-irrigating farms with their owner names in one query
    db_active: dict[str, dict] = {}
    try:
        rows = db.execute(text("""
            SELECT
                f.id::text,
                f.name,
                COALESCE(u.full_name, split_part(u.email, '@', 1)) AS owner_name
            FROM farms f
            JOIN users u ON f.user_id = u.id
            WHERE f.irrigation_status = true
        """)).fetchall()
        for row in rows:
            db_active[str(row[0])] = {"name": str(row[1]), "owner_name": str(row[2])}
    except Exception as e:
        logger.warning("Telemetry DB query failed: %s", e)

    now = datetime.utcnow()
    result = []

    with _irrigation_lock:
        sessions_snapshot = list(_active_sessions.values())

    tracked_ids = set()

    for s in sessions_snapshot:
        time_left = max(0, int((s.end_time - now).total_seconds()))
        if time_left == 0:
            continue  # stale entry — deregister worker hasn't fired yet
        tracked_ids.add(s.farm_id)
        elapsed = s.total_duration_seconds - time_left
        progress_pct = round(
            min(100.0, (elapsed / s.total_duration_seconds) * 100), 1
        ) if s.total_duration_seconds > 0 else 0.0
        water_left_liters = max(0, int((time_left / 60) * s.flow_rate_lpm))
        owner_name = db_active.get(s.farm_id, {}).get("owner_name", "")
        result.append({
            "farm_id":                s.farm_id,
            "farm_name":              s.farm_name,
            "owner_name":             owner_name,
            "time_left_seconds":      time_left,
            "total_duration_seconds": s.total_duration_seconds,
            "water_left_liters":      water_left_liters,
            "progress_pct":           progress_pct,
            "flow_rate_lpm":          s.flow_rate_lpm,
            "timer_available":        True,
        })

    # DB fallback — farms active in DB but not in the in-memory timer registry
    for fid, info in db_active.items():
        if fid not in tracked_ids:
            result.append({
                "farm_id":                fid,
                "farm_name":              info["name"],
                "owner_name":             info["owner_name"],
                "time_left_seconds":      None,
                "total_duration_seconds": None,
                "water_left_liters":      None,
                "progress_pct":           None,
                "flow_rate_lpm":          50,
                "timer_available":        False,
            })

    return result
