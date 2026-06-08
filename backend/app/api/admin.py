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
            # Keep the channel open and listening for heartbeats
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(websocket)

# Public helper function we will call later from your AI Agent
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
                text("UPDATE farms SET is_irrigating = true WHERE name = :farm_id"),
                {"farm_id": payload.farm_id}
            )
            db.commit() # Save to PostgreSQL
            
            await log_to_admin(f"✅ Admin APPROVED execution for farm '{payload.farm_id}'", "LOG")
            return {
                "status": "executed",
                "message": f"Irrigation authorized. Database updated for {payload.farm_id}."
            }
        except Exception as e:
            db.rollback()
            await log_to_admin(f"⚠️ Database write error: {str(e)}", "LOG")
            raise HTTPException(status_code=500, detail="Database write error")
    else:
        try:
            db.execute(
                text("UPDATE farms SET is_irrigating = false WHERE name = :farm_id"),
                {"farm_id": payload.farm_id}
            )
            db.commit()
            
            await log_to_admin(f"❌ Admin DENIED execution for farm '{payload.farm_id}'", "LOG")
            return {
                "status": "denied",
                "message": "Action rejected. System locked down."
            }
        except Exception as e:
            db.rollback()
            raise HTTPException(status_code=500, detail="Database write error")

@router.get("/mock-trigger")
async def trigger_mock_card():
    await log_to_admin({
        "action": "Activate Smart Irrigation Valves",
        "farm_id": "hakama"
    }, "APPROVAL_REQUIRED")
    return {"message": "Mock card dispatched to dashboard successfully!"}

@router.get("/users/all")
def get_all_system_users(db: Session = Depends(get_db)):
    try:
        result = db.execute(text("SELECT id, username, email, role FROM users")).fetchall()
        users_list = []
        for row in result:
            users_list.append({
                "id": str(row[0]),
                "username": row[1],
                "email": row[2],
                "role": row[3]
            })
        return users_list
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to fetch global user matrix: {str(e)}")

# ─── RESTORED & ALIGNED REAL-TIME MASTER DATA COMPILATION MATRIX ───────────────
@router.get("/master-data")
def get_all_system_master_data(db: Session = Depends(get_db)):
    master_data = {
        "users": [], "farms": [], "crops": [], 
        "weather_logs": [], "recommendations": [], "chat_logs": []
    }
    
    try:
        # 1. USERS
        u_rows = db.execute(text("SELECT * FROM users")).mappings().all()
        master_data["users"] = [{
            "id": str(r.get("id")),
            "username": r.get("email").split('@')[0] if r.get("email") else "User",
            "email": r.get("email"),
            "role": r.get("role") or "farmer"
        } for r in u_rows]

        # 2. FARMS
        f_rows = db.execute(text("SELECT * FROM farms")).mappings().all()
        master_data["farms"] = [{
            "id": str(r.get("id")),
            "name": r.get("name"),
            "user_id": str(r.get("user_id")),
            "is_irrigating": bool(r.get("is_irrigating"))
        } for r in f_rows]

        # 3. CROPS (Targeting real table 'farm_crops')
        c_rows = db.execute(text("SELECT * FROM farm_crops")).mappings().all()
        master_data["crops"] = [{
            "id": str(r.get("id")),
            "farm_id": str(r.get("farm_id")),
            "crop_type": r.get("crop_name") or r.get("crop_type") or "Crop Profile",
            "planting_date": str(r.get("planting_date") or "N/A")
        } for r in c_rows]

        # 4. WEATHER LOGS (With fallback verification for temperature & humidity keys)
        w_rows = db.execute(text("SELECT * FROM weather_logs ORDER BY id DESC LIMIT 10")).mappings().all()
        master_data["weather_logs"] = [{
            "id": str(r.get("id")),
            "temperature": r.get("temperature") if r.get("temperature") is not None else r.get("temp") if r.get("temp") else "N/A" ,
            "humidity": r.get("humidity") if r.get("humidity") is not None else r.get("humid") if r.get("humid") else "N/A",
            "created_at": str(r.get("timestamp") or r.get("created_at") or "N/A")
        } for r in w_rows]

        # 5. RECOMMENDATIONS (With fallback verification for amount values)
        r_rows = db.execute(text("SELECT * FROM irrigation_recommendations ORDER BY id DESC LIMIT 10")).mappings().all()
        master_data["recommendations"] = [{
            "id": str(r.get("id")),
            "farm_id": str(r.get("farm_id")),
            "text": f"Apply {r.get('water_amount_mm')}mm of water" if r.get('water_amount_mm') is not None else f"Apply {r.get('amount')}mm of water" if r.get('amount') is not None else "Standard Recommendation",
            "created_at": str(r.get("created_at") or r.get("timestamp") or "N/A")
        } for r in r_rows]

        # 6. CHAT LOGS (Targeting real table 'chat_messages')
        ch_rows = db.execute(text("SELECT * FROM chat_messages ORDER BY id DESC LIMIT 10")).mappings().all()
        master_data["chat_logs"] = [{
            "id": str(r.get("id")),
            "user_id": str(r.get("user_id")),
            "message": r.get("user_query") or r.get("message") or "Query text",
            "response": r.get("ai_response") or r.get("response") or "AI response text",
            "created_at": str(r.get("timestamp") or r.get("created_at") or "N/A")
        } for r in ch_rows]

    except Exception as e:
        print(f"❌ Real-time mapping layout adjustment fault: {str(e)}")
        
    return master_data


@router.get("/debug-weather")
def debug_weather_logs(db: Session = Depends(get_db)):
    try:
        # 1. Execute a raw unfiltered query
        result = db.execute(text("SELECT * FROM weather_logs LIMIT 10"))
        
        # 2. Extract the exact column names directly from the database engine
        columns = list(result.keys())
        raw_tuples = result.fetchall()
        
        # 3. Zip the actual columns and raw values together with absolutely no default fallbacks
        unfiltered_rows = []
        for row in raw_tuples:
            row_map = {}
            for index, col_name in enumerate(columns):
                row_map[col_name] = row[index]
            unfiltered_rows.append(row_map)
            
        # 4. Force print directly to your terminal logs (docker-compose logs backend)
        print("\n🔍 🚨 --- RAW WEATHER LOGS TELEMETRY DEBUG START --- 🚨 🔍")
        print(f"Database Columns Found: {columns}")
        print(f"Raw Database Row Contents: {unfiltered_rows}")
        print("🔍 🚨 --- RAW WEATHER LOGS TELEMETRY DEBUG END --- 🚨 🔍\n")
        
        return {
            "postgres_columns_detected": columns,
            "raw_unfiltered_database_rows": unfiltered_rows
        }
    except Exception as e:
        return {"error": f"Raw diagnostic query failed: {str(e)}"}


@router.delete("/users/{user_id}")
async def delete_system_user(user_id: str, db: Session = Depends(get_db)):
    try:
        # 1. Purge all chat logs associated with this user
        db.execute(
            text("DELETE FROM chat_messages WHERE user_id = :user_id"),
            {"user_id": user_id}
        )
        
        # 2. Purge all irrigation recommendations tied to this user's farms
        db.execute(
            text("""
                DELETE FROM irrigation_recommendations 
                WHERE farm_id IN (SELECT id FROM farms WHERE user_id = :user_id)
            """),
            {"user_id": user_id}
        )
        
        # 3. Purge all crop profiles tied to this user's farms
        db.execute(
            text("""
                DELETE FROM farm_crops 
                WHERE farm_id IN (SELECT id FROM farms WHERE user_id = :user_id)
            """),
            {"user_id": user_id}
        )
        
        # 4. Purge the farms belonging to this user
        db.execute(
            text("DELETE FROM farms WHERE user_id = :user_id"),
            {"user_id": user_id}
        )
        
        # 5. Finally, safely delete the user record itself now that dependencies are clear
        db.execute(
            text("DELETE FROM users WHERE id = :user_id"),
            {"user_id": user_id}
        )
        
        # Commit all deletions together as a single atomic transaction
        db.commit()
        
        # Stream confirmation log to the dashboard timeline terminal
        await log_to_admin(f"🗑️ Admin fully purged user ID and all relational dependencies: {user_id}", "LOG")
        
        return {"status": "success", "message": "User and all associated farm/chat records purged successfully."}
        
    except Exception as e:
        db.rollback()
        logger.error(f"Purge operation aborted: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Database cascade deletion failure: {str(e)}")