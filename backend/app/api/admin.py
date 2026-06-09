from fastapi import APIRouter, WebSocket, WebSocketDisconnect, Query, Depends, HTTPException
from pydantic import BaseModel
from typing import Optional
from sqlalchemy.orm import Session
from sqlalchemy import text
from app.database import get_db # Connects to backend/app/database.py
import json
import logging

logger = logging.getLogger(__name__)

# Create the isolated admin router
router = APIRouter(prefix="/admin", tags=["admin"])

# ─── THE WEBSOCKET CONNECTION MANAGER ────────────────────────────────────────
class AdminConnectionManager:
    def __init__(self):
        self.active_connections: list[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)
        logger.info(f" Dashboard connected. Active tabs: {len(self.active_connections)}")

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)
        logger.info(f" Dashboard disconnected. Active tabs: {len(self.active_connections)}")

    async def broadcast(self, message: dict):
        payload = json.dumps(message)
        for connection in self.active_connections:
            try:
                await connection.send_text(payload)
            except Exception:
                pass

manager = AdminConnectionManager()

# ─── THE LOGGING ENDPOINT (WEBSOCKET) ───────────────────────────────────────
@router.websocket("/ws/logs")
async def websocket_endpoint(websocket: WebSocket):
    await manager.connect(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(websocket)

# Public helper function called from the AI Agent
async def log_to_admin(message: str, log_type: str = "LOG"):
    payload = {"type": log_type, "data": message}
    await manager.broadcast(payload)

# ─── THE APPROVAL GATEWAY (REST API) ─────────────────────────────────────────
class ApprovalPayload(BaseModel):
    action: str
    farm_id: str
    approved: bool

@router.post("/approve")
async def process_agent_approval(payload: ApprovalPayload, db: Session = Depends(get_db)):
    if payload.approved:
        try:
            db.execute(
                text("UPDATE farms SET is_irrigating = true WHERE name = :name"),
                {"name": payload.farm_id}
            )
            db.commit()
            await log_to_admin(f"✅ Admin APPROVED execution for farm '{payload.farm_id}'", "LOG")
            return {"status": "executed", "message": "Irrigation authorized."}
        except Exception as e:
            db.rollback()
            raise HTTPException(status_code=500, detail="Database write error")
    else:
        try:
            db.execute(
                text("UPDATE farms SET is_irrigating = false WHERE name = :name"),
                {"name": payload.farm_id}
            )
            db.commit()
            await log_to_admin(f"❌ Admin DENIED execution for farm '{payload.farm_id}'", "LOG")
            return {"status": "denied", "message": "Action rejected."}
        except Exception as e:
            db.rollback()
            raise HTTPException(status_code=500, detail="Database write error")

@router.get("/mock-trigger")
async def trigger_mock_card():
    await log_to_admin({"action": "Activate Smart Irrigation Valves", "farm_id": "maan"}, "APPROVAL_REQUIRED")
    return {"message": "Mock card dispatched successfully!"}

# ─── REAL-TIME MASTER DATA COMPILATION ENGINE ───────────────────
@router.get("/master-data")
def get_all_system_master_data(db: Session = Depends(get_db)):
    master_data = {
        "users": [], "farms": [], "crops": [], 
        "weather_logs": [], "recommendations": [], "chat_logs": []
    }
    
    def resolve_row_dict(result_cursor, row_data):
        cols = list(result_cursor.keys())
        return {cols[i]: row_data[i] for i in range(len(cols))}
    
    # 1. USERS
    try:
        res = db.execute(text("SELECT * FROM users"))
        for r in res.fetchall():
            d = resolve_row_dict(res, r)
            email_val = d.get("email") or ""
            master_data["users"].append({
                "id": str(d.get("id") or d.get("user_id") or "N/A"),
                "username": d.get("username") or (email_val.split('@')[0] if email_val else "User"),
                "email": email_val or "N/A",
                "role": d.get("role") or "farmer"
            })
    except Exception as e:
        print(f"⚠️ Users adaptive fetch warning: {str(e)}")

    # 2. FARMS
    try:
        res = db.execute(text("SELECT * FROM farms"))
        for r in res.fetchall():
            d = resolve_row_dict(res, r)
            master_data["farms"].append({
                "id": str(d.get("id") or d.get("farm_id") or "N/A"),
                "name": d.get("name") or "Unknown Farm",
                "user_id": str(d.get("user_id") or "N/A"),
                "is_irrigating": bool(d.get("is_irrigating"))
            })
    except Exception as e:
        print(f"⚠️ Farms adaptive fetch warning: {str(e)}")

    # 3. CROPS
    try:
        res = db.execute(text("SELECT * FROM farm_crops"))
        for r in res.fetchall():
            d = resolve_row_dict(res, r)
            master_data["crops"].append({
                "id": str(d.get("id") or d.get("crop_id") or "N/A"),
                "farm_id": str(d.get("farm_id") or "N/A"),
                "crop_type": d.get("crop_name") or d.get("crop_type") or "N/A",
                "planting_date": str(d.get("planting_date") or "N/A")
            })
    except Exception as e:
        print(f"⚠️ Crops adaptive fetch warning: {str(e)}")

    # 4. WEATHER LOGS
    try:
        res = db.execute(text("SELECT * FROM weather_logs ORDER BY id DESC LIMIT 10"))
        for r in res.fetchall():
            d = resolve_row_dict(res, r)
            temp_val = next((d[k] for k in ["temperature", "temp", "temperature_c"] if k in d and d[k] is not None), "N/A")
            humid_val = next((d[k] for k in ["humidity", "humid", "humidity_percentage"] if k in d and d[k] is not None), "N/A")
            time_val = next((str(d[k]) for k in ["timestamp", "created_at", "date"] if k in d and d[k] is not None), "N/A")
            master_data["weather_logs"].append({
                "id": str(d.get("id") or "N/A"), "temperature": temp_val, "humidity": humid_val, "created_at": time_val
            })
    except Exception as e:
        print(f"⚠️ Weather logs adaptive fetch warning: {str(e)}")

    # 5. RECOMMENDATIONS
    try:
        res = db.execute(text("SELECT * FROM irrigation_recommendations ORDER BY id DESC LIMIT 10"))
        for r in res.fetchall():
            d = resolve_row_dict(res, r)
            amt_val = next((d[k] for k in ["water_amount_mm", "amount", "water_needed"] if k in d and d[k] is not None), None)
            time_val = next((str(d[k]) for k in ["created_at", "timestamp", "date"] if k in d and d[k] is not None), "N/A")
            master_data["recommendations"].append({
                "id": str(d.get("id") or "N/A"), "farm_id": str(d.get("farm_id") or "N/A"),
                "text": f"Apply {amt_val}mm of water" if amt_val is not None else "Standard Recommendation",
                "created_at": time_val
            })
    except Exception as e:
        print(f"⚠️ Recommendations adaptive fetch warning: {str(e)}")

    # 6. CHAT LOGS
    try:
        res = db.execute(text("SELECT * FROM chat_messages ORDER BY id DESC LIMIT 10"))
        for r in res.fetchall():
            d = resolve_row_dict(res, r)
            msg_val = next((d[k] for k in ["user_query", "message", "query_text"] if k in d), "N/A")
            resp_val = next((d[k] for k in ["ai_response", "response", "reply_text"] if k in d), "N/A")
            time_val = next((str(d[k]) for k in ["timestamp", "created_at", "date"] if k in d and d[k] is not None), "N/A")
            master_data["chat_logs"].append({
                "id": str(d.get("id") or "N/A"), "user_id": str(d.get("user_id") or "N/A"),
                "message": msg_val, "response": resp_val, "created_at": time_val
            })
    except Exception as e:
        print(f"⚠️ Chat logs adaptive fetch warning: {str(e)}")
        
    return master_data

# ─── RELIABLE CASCADING DATABASE PURGE SYSTEM ────────────────────────────────
@router.delete("/users/{user_id}")
async def delete_system_user(user_id: str, db: Session = Depends(get_db)):
    try:
        print(f"\n🗑️ [START] Initiating full cascade purge for user_id: {user_id}")
        
        # 1. Fetch all farm IDs belonging to this user first to resolve deep foreign keys
        farm_rows = db.execute(
            text("SELECT id FROM farms WHERE user_id = :user_id"), 
            {"user_id": user_id}
        ).fetchall()
        farm_ids = [str(row[0]) for row in farm_rows]
        print(f"🔍 Found linked farm IDs to clear: {farm_ids}")

        # 2. Clear chat messages recorded by this user
        db.execute(text("DELETE FROM chat_messages WHERE user_id = :user_id"), {"user_id": user_id})

        # 3. Clear all deep farm metrics using explicit IDs to bypass structural variations
        if farm_ids:
            for f_id in farm_ids:
                try:
                    db.execute(text("DELETE FROM weather_logs WHERE farm_id = :f_id"), {"f_id": f_id})
                except Exception as e:
                    print(f"⚠️ Weather logs table bypass or naming variance: {str(e)}")
                
                try:
                    db.execute(text("DELETE FROM irrigation_recommendations WHERE farm_id = :f_id"), {"f_id": f_id})
                except Exception as e:
                    print(f"⚠️ Recommendations table bypass or naming variance: {str(e)}")
                    
                try:
                    db.execute(text("DELETE FROM farm_crops WHERE farm_id = :f_id"), {"f_id": f_id})
                except Exception as e:
                    print(f"⚠️ Crops table bypass or naming variance: {str(e)}")

            # 4. Now that dependencies are cleared, delete the primary farm rows
            db.execute(text("DELETE FROM farms WHERE user_id = :user_id"), {"user_id": user_id})
            print(f"✅ Successfully deleted farms linked to user: {user_id}")

        # 5. Finally, delete the core user record
        db.execute(text("DELETE FROM users WHERE id = :user_id"), {"user_id": user_id})
        
        # Save all actions together as an atomic transaction
        db.commit()
        print(f"🎉 [SUCCESS] User {user_id} and all related farm systems successfully purged from database.")
        
        await log_to_admin(f"🗑️ Admin fully purged user ID and all farm components: {user_id}", "LOG")
        return {"status": "success", "message": "User and linked farms successfully removed."}
        
    except Exception as e:
        db.rollback()
        print(f"❌ [CRITICAL DELETION FAILURE]: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Database constraint block: {str(e)}")