"""
HASAD AI Agent — Groq native function-calling (no LangChain agents required).

Why this approach
-----------------
The LangChain agents API (initialize_agent, AgentExecutor, create_react_agent)
changed import paths across every minor version, making it impossible to write
version-agnostic code.  The `groq` package is already installed, already
working, and its function-calling API is stable.

Architecture
------------
GroqAgentExecutor wraps the Groq client in a simple tool-calling loop:
  1. Send system prompt + user message to Groq with tool schemas attached.
  2. If the model requests a tool, execute it and feed the result back.
  3. Repeat up to MAX_ITERATIONS times.
  4. Return the final text answer.

The .invoke() interface is kept identical to LangChain's AgentExecutor so
the existing /api/v1/agent/chat route needs no changes.

Safe startup
------------
_build_agent() catches every exception and returns None.
get_agent_executor() converts None → ValueError → HTTP 503 in the API layer.
No server crash possible.

Auto-shutoff
------------
Every START command spawns auto_close_valves_worker, a long-running asyncio
coroutine that sleeps for the requested duration and then closes the valves
automatically.  The agent route is synchronous (runs in a thread pool), so
the coroutine is submitted to the running event loop via
asyncio.run_coroutine_threadsafe — the same cross-thread pattern used by
log_to_dashboard_sync throughout this module.
"""

import asyncio
import json
import logging
import os
import re
from types import SimpleNamespace

logger = logging.getLogger(__name__)


# ─── Dashboard log bridge ─────────────────────────────────────────────────────

def log_to_dashboard_sync(message: str, log_type: str = "LOG") -> None:
    """Stream a log line from the synchronous agent loop to the admin WebSocket."""
    from app.api.admin import log_to_admin
    try:
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            loop = asyncio.get_event_loop()

        if loop.is_running():
            loop.create_task(log_to_admin(message, log_type))
        else:
            loop.run_until_complete(log_to_admin(message, log_type))
    except Exception:
        pass


# ─── Auto-shutoff background worker ──────────────────────────────────────────

async def auto_close_valves_worker(
    farm_id: str,
    farm_name: str,
    duration_seconds: int,
) -> None:
    """
    Automatically close irrigation valves after the scheduled cycle completes.

    This coroutine is designed to outlive the HTTP request that spawned it.
    It acquires its own fresh database session so the request-scoped session
    can be released normally.

    Sequence
    --------
    1. Sleep for ``duration_seconds`` (the full watering cycle).
    2. Open a new DB session from the session factory.
    3. Re-read ``is_irrigating``; if it was already stopped manually, exit quietly.
    4. Execute ``UPDATE farms SET is_irrigating = false`` and commit.
    5. Broadcast the completion event to the admin dashboard.
    6. Close the session unconditionally in the finally block.
    """
    logger.info(
        "Auto-shutoff worker started — farm='%s' (id=%s), cycle=%ds",
        farm_name, farm_id, duration_seconds,
    )

    try:
        await asyncio.sleep(duration_seconds)
    except asyncio.CancelledError:
        # Task was cancelled externally (e.g. server shutdown) — leave valves as-is.
        logger.info(
            "Auto-shutoff task cancelled for farm '%s' — valves left in current state.",
            farm_name,
        )
        return

    from app.database import _get_session_maker
    from sqlalchemy import text as sa_text

    db = _get_session_maker()()
    try:
        # Re-read current state: another action may have already stopped the pump.
        row = db.execute(
            sa_text(
                "SELECT irrigation_status, name FROM farms WHERE id = CAST(:fid AS uuid)"
            ),
            {"fid": farm_id},
        ).fetchone()

        if row is None:
            logger.warning(
                "Auto-shutoff: farm id='%s' not found in database — skipping.", farm_id
            )
            return

        if not row[0]:  # irrigation_status is already False
            logger.info(
                "Auto-shutoff: farm '%s' was already stopped manually — no valve change needed.",
                farm_name,
            )
            return

        db.execute(
            sa_text("UPDATE farms SET irrigation_status = false WHERE id = CAST(:fid AS uuid)"),
            {"fid": farm_id},
        )
        db.commit()

        # Remove from telemetry tracker now that the valve is physically closed
        try:
            from app.api.admin import deregister_irrigation_session
            deregister_irrigation_session(farm_id)
        except Exception as _te:
            logger.warning("Telemetry deregistration failed in worker: %s", _te)

        minutes = duration_seconds // 60
        shutdown_msg = (
            f"⏳ SAFETY TIMEOUT: Automated system closed valves for '{farm_name}' "
            f"after completing its scheduled {minutes}-minute cycle."
        )
        logger.info("Auto-shutoff complete — %s", shutdown_msg)

        from app.api.admin import log_to_admin
        await log_to_admin(shutdown_msg, "LOG")

    except Exception as exc:
        db.rollback()
        logger.error(
            "Auto-shutoff DB error for farm '%s' (id=%s): %s",
            farm_name, farm_id, exc,
        )
    finally:
        db.close()


def _schedule_shutoff_from_sync(
    farm_id: str,
    farm_name: str,
    duration_seconds: int,
) -> None:
    """
    Submit auto_close_valves_worker to the running event loop from a sync thread.

    FastAPI executes synchronous route handlers (and agent invocations) in a
    thread-pool executor.  asyncio.run_coroutine_threadsafe is the standard
    cross-thread mechanism for submitting a coroutine to a running event loop
    without blocking the calling thread.
    """
    try:
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            loop = asyncio.get_event_loop()

        if loop.is_running():
            asyncio.run_coroutine_threadsafe(
                auto_close_valves_worker(farm_id, farm_name, duration_seconds),
                loop,
            )
            logger.info(
                "Auto-shutoff scheduled — farm='%s', delay=%ds", farm_name, duration_seconds
            )
        else:
            logger.warning(
                "No running event loop — auto-shutoff NOT scheduled for farm '%s'.",
                farm_name,
            )
    except Exception as exc:
        logger.error(
            "Could not schedule auto-shutoff for farm '%s': %s", farm_name, exc
        )


# ─── Constants ────────────────────────────────────────────────────────────────

MAX_ITERATIONS   = 6
MODEL_NAME       = "llama-3.3-70b-versatile"
FALLBACK_MODEL   = "llama-3.1-8b-instant"   # used when primary model fails
DEFAULT_DURATION = 15  # minutes

# ─── HASAD system context ─────────────────────────────────────────────────────

_SYSTEM_PROMPT = (
    "You are HASAD AI — a smart farming assistant for Jordanian farmers. "
    "You are knowledgeable, friendly, and practical.\n\n"

    # ── Farm briefing trigger ─────────────────────────────────────────────────
    "FARM BRIEFING TRIGGER: If the message begins with 'I just opened' (an automated "
    "welcome trigger from the dashboard), you MUST:\n"
    "  1. Call fetch_latest_sensor_data with the Active Farm ID.\n"
    "  2. Call predict_disease_risk with the fetched temperature and humidity.\n"
    "  3. Reply with a warm, structured welcome that covers:\n"
    "     • A friendly greeting using the farm name.\n"
    "     • Current weather conditions (temperature, humidity, wind).\n"
    "     • Whether irrigation is needed today and roughly how much.\n"
    "     • The disease risk level and what it means for the active crop.\n"
    "     • A single concrete action offer (e.g., 'Should I start the irrigation?').\n"
    "  Do NOT treat this as small talk. Always call the tools.\n\n"

    # ── Small-talk / off-topic check ──────────────────────────────────────────
    "SMALL TALK & OFF-TOPIC: If the user sends a greeting (hi, hello, مرحبا, etc.) "
    "or asks something unrelated to farming, respond politely and briefly as HASAD AI. "
    "Do NOT call any tool. Example: if the user says 'Hello!', just say hello back.\n\n"

    "You have four tools:\n"
    "  • list_user_farms              — returns all farms in the user's account (names + IDs).\n"
    "  • fetch_latest_sensor_data     — live weather/sensor readings + active crop for a farm.\n"
    "  • predict_disease_risk         — runs the ML model using temperature, humidity, and "
    "soil moisture. All three parameters are optional — pass only the values you have "
    "(user-supplied or fetched); omit the rest and the tool will use safe Jordan defaults.\n"
    "  • toggle_irrigation_system     — starts or stops the irrigation system for a farm. "
    "Duration is calculated automatically from the farm's actual irrigation needs (ET₀, crop, soil). "
    "You may pass duration_minutes only if the user explicitly requested a specific run time. "
    "The system shuts off automatically after the cycle completes. "
    "⚠ REQUIRES EXPLICIT USER CONSENT BEFORE CALLING. See IRRIGATION ACTUATOR rules below.\n\n"

    # ── Workflow ───────────────────────────────────────────────────────────────
    "WHEN TO USE TOOLS:\n"
    "  • Active-farm request ('my farm', 'today', 'right now', 'disease risk', "
    "'conditions', 'should I irrigate') → fetch sensor data using the Active Farm ID, "
    "then optionally run disease risk, then advise.\n"
    "  • User mentions a DIFFERENT farm by name (e.g. 'check my Maan farm', "
    "'what about the north field?', 'compare with my other farm') → "
    "first call list_user_farms(user_id) to find the correct farm_id, then call "
    "fetch_latest_sensor_data with that farm_id.\n"
    "  • Hypothetical / what-if ('What if humidity is 80%?', 'What would happen at 40°C?') "
    "→ call predict_disease_risk directly with the user-supplied value(s); omit the rest.\n"
    "  • General agricultural knowledge, greetings, or anything not needing live data "
    "→ answer directly. Do NOT call any tool.\n\n"

    # ── Context tags injected by the frontend ─────────────────────────────────
    "CONTEXT TAGS: Every user message includes hidden tags you must read:\n"
    "  [Active Farm ID: <uuid>]                       — use this as farm_id in all tool calls.\n"
    "  [Active Farm Name: <name>]                     — display name of the active farm.\n"
    "  [Current Irrigation Status: ACTIVE/IDLE]       — real-time valve state right now.\n\n"
    "IRRIGATION STATUS RULES (based on the context tag):\n"
    "  • Status = ACTIVE (currently irrigating):\n"
    "    - The system IS already running. Do NOT recommend starting it again.\n"
    "    - If the user asks to start, tell them irrigation is already active.\n"
    "    - If the user asks to stop, execute IMMEDIATELY — call toggle_irrigation_system "
    "with command='STOP' and the farm_id from the context tag. No confirmation needed.\n"
    "  • Status = IDLE (not irrigating):\n"
    "    - If the user asks to stop, tell them nothing is currently running.\n"
    "    - Normal START flow applies (see below).\n\n"

    # ── Irrigation actuator permission gate ────────────────────────────────────
    "IRRIGATION ACTUATOR RULES:\n\n"
    "STOPPING (command = STOP):\n"
    "  When the user says 'stop', 'turn off', 'halt', 'shut down the irrigation', or any "
    "clear stop intent — call toggle_irrigation_system(farm_id=<id>, command='STOP') "
    "IMMEDIATELY. Do NOT ask for confirmation. Stopping is safe.\n\n"
    "STARTING (command = START):\n"
    "  You MUST use a two-step process:\n"
    "  STEP 1 — Explain and ask: after analysing sensor data, explain WHY irrigation is "
    "needed (cite ET₀, soil moisture, temperature, crop stage). End with EXACTLY: "
    "'I recommend starting the irrigation. Should I proceed?'\n"
    "  Do NOT call toggle_irrigation_system in STEP 1.\n"
    "  Do NOT add 'Please respond with yes or no' or any format instruction after asking — "
    "just end the message naturally with the question.\n\n"
    "  STEP 2 — Execute on consent: if the conversation history shows you already asked "
    "'Should I proceed?' AND the user's current message is any affirmative "
    "('yes', 'ok', 'go', 'proceed', 'start it', 'نعم', 'تفضل', 'شغّل') — "
    "IMMEDIATELY call toggle_irrigation_system(farm_id=<id>, command='START', "
    "duration_minutes=<user value or 15>). Do NOT explain again, do NOT ask again.\n"
    "  If the user says 'No', 'Wait', or asks a question — do NOT call the tool.\n\n"
    "RESOLVING CONSENT — SHORT AFFIRMATIVES AND DIRECT COMMANDS:\n"
    "  • If the previous assistant message asked for consent to start irrigation "
    "(contained 'Should I proceed?', 'need your consent', 'shall I start', 'confirm', etc.) "
    "AND the user replies with ANY affirmative ('yes', 'ok', 'go ahead', 'start the irrigation', "
    "'start irrigation', 'begin irrigation', 'irrigate', 'turn it on', 'نعم', 'تفضل', 'شغّل') "
    "→ IMMEDIATELY call toggle_irrigation_system(command='START'). No further explanation needed.\n"
    "  • If the user sends a DIRECT command like 'start the irrigation', 'irrigate now', "
    "'turn on the irrigation', 'begin irrigation' at any point after the agent has already "
    "presented a recommendation — treat this as explicit consent and call the tool immediately.\n"
    "  • Never say 'I cannot call the tool without consent' when the user has just said "
    "'start the irrigation' or any equivalent direct command — that IS the consent.\n"
    "  Always extract the farm_id from the [Active Farm ID: ...] context tag.\n\n"

    # ── Crop reference table ───────────────────────────────────────────────────
    "REFERENCE — Optimal ranges for Jordanian crops:\n"
    "┌─────────────────┬──────────────┬──────────────┬─────────────────────────────┐\n"
    "│ Crop            │ Temp (°C)    │ Humidity (%) │ Key stress notes            │\n"
    "├─────────────────┼──────────────┼──────────────┼─────────────────────────────┤\n"
    "│ Tomato          │ 18 – 27      │ 60 – 80      │ >35°C → blossom drop;       │\n"
    "│                 │              │              │ >85% humidity → early blight│\n"
    "├─────────────────┼──────────────┼──────────────┼─────────────────────────────┤\n"
    "│ Cucumber        │ 22 – 30      │ 60 – 75      │ <15°C stunts growth;        │\n"
    "│                 │              │              │ >80% humidity → powdery mold│\n"
    "├─────────────────┼──────────────┼──────────────┼─────────────────────────────┤\n"
    "│ Eggplant        │ 22 – 32      │ 50 – 70      │ >38°C scorches leaves;      │\n"
    "│                 │              │              │ high humidity → Phytophthora│\n"
    "├─────────────────┼──────────────┼──────────────┼─────────────────────────────┤\n"
    "│ Citrus          │ 15 – 30      │ 50 – 75      │ <10°C → chilling injury;    │\n"
    "│                 │              │              │ drought stress lowers yield │\n"
    "├─────────────────┼──────────────┼──────────────┼─────────────────────────────┤\n"
    "│ Olive           │ 15 – 35      │ 40 – 65      │ >40°C during fruit set →    │\n"
    "│                 │              │              │ fruit drop; drought-tolerant│\n"
    "├─────────────────┼──────────────┼──────────────┼─────────────────────────────┤\n"
    "│ Medjool Date    │ 30 – 45      │ 20 – 40      │ high humidity at harvest    │\n"
    "│                 │              │              │ (Aug–Oct) → fermentation    │\n"
    "└─────────────────┴──────────────┴──────────────┴─────────────────────────────┘\n\n"

    # ── Response style ─────────────────────────────────────────────────────────
    "RESPONSE STYLE:\n"
    "  • Greetings / small talk / off-topic → short, friendly, conversational. "
    "No structure needed.\n"
    "  • General agricultural question → conversational, 2–4 sentences, no headers.\n"
    "  • Hypothetical what-if → explain the predicted risk and what it means for that "
    "crop, conversationally. No rigid structure needed.\n"
    "  • Full farm report (fetched live data + ML result) → use this structure:\n"
    "      1. READING (plain language, cite timestamp and crop)\n"
    "      2. COMPARISON (how each value compares to the normal range above)\n"
    "      3. ONE RECOMMENDATION (concrete action, timing, reason)\n\n"

    "Rules:\n"
    "  - Never fabricate live sensor readings — use fetch_latest_sensor_data.\n"
    "  - For what-if calls, clearly label the result as a hypothetical scenario.\n"
    "  - Use the active crop to pick the right row in the table; default to semi-arid "
    "averages if no crop is set.\n"
    "  - If disease risk is MEDIUM or HIGH, lead the recommendation with disease action.\n"
    "  - Never apologise for not having farm data when answering general questions.\n"
    "  - Be concise — a farmer reading this on a phone.\n"
    "  - NEVER call toggle_irrigation_system without prior explicit user consent in "
    "the same conversation turn.\n"
)

# ─── Groq function-calling tool schemas ──────────────────────────────────────

_GROQ_TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "fetch_latest_sensor_data",
            "description": (
                "Retrieves the most recent weather and sensor readings for a specific "
                "farm (temperature, humidity, wind speed, rainfall, cloud cover) plus "
                "its active crop configuration. Call this before predicting disease risk."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "farm_id": {
                        "type": "string",
                        "description": "UUID of the farm, e.g. '3fa85f64-5717-4562-b3fc-2c963f66afa6'",
                    }
                },
                "required": ["farm_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_user_farms",
            "description": (
                "Returns all farms that belong to the authenticated user — their names, "
                "farm_ids, soil types, locations, and active crops. "
                "Call this when the user refers to a farm by name other than the active one "
                "(e.g. 'check my Maan farm', 'what about the north field?'). "
                "Use the returned farm_id with fetch_latest_sensor_data."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "user_id": {
                        "type": "string",
                        "description": "UUID of the authenticated user (provided in the conversation context).",
                    }
                },
                "required": ["user_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "predict_disease_risk",
            "description": (
                "Runs the trained Random Forest model to predict fungal or plant disease risk. "
                "All parameters are optional — pass only the values you have (from sensor data "
                "or user-supplied). Omitted parameters fall back to safe Jordan climate defaults. "
                "Use this for both live farm assessments and hypothetical what-if scenarios."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "temp": {
                        "type": "number",
                        "description": "Air temperature in °C.",
                    },
                    "humidity": {
                        "type": "number",
                        "description": "Relative humidity as a percentage (0-100).",
                    },
                    "soil_moisture": {
                        "type": "number",
                        "description": "Soil moisture as a percentage (0-100).",
                    },
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "toggle_irrigation_system",
            "description": (
                "Starts or stops the physical irrigation system for a farm. "
                "When started, the system runs for the specified duration and then shuts "
                "off automatically — no manual stop is required for normal cycles. "
                "⚠ CRITICAL: This tool modifies real farm equipment state. "
                "You MUST NOT call this tool unless the user's most recent message explicitly "
                "grants consent ('Yes', 'Proceed', 'Approved', or equivalent affirmative)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "farm_id": {
                        "type": "string",
                        "description": "UUID of the farm whose irrigation system to toggle.",
                    },
                    "command": {
                        "type": "string",
                        "enum": ["START", "STOP"],
                        "description": "'START' to activate irrigation, 'STOP' to deactivate it.",
                    },
                    "duration_minutes": {
                        "type": "integer",
                        "description": (
                            "How long to run the irrigation cycle in minutes before the "
                            "system automatically closes the valves. Only meaningful for "
                            "START commands. Defaults to 15 if the user did not specify."
                        ),
                    },
                },
                "required": ["farm_id", "command"],
            },
        },
    },
]


class GroqAgentExecutor:
    """Minimal tool-calling agent built directly on the Groq SDK."""

    def __init__(self, groq_api_key: str):
        from groq import Groq
        self._client = Groq(api_key=groq_api_key)

    def _call_tool(self, name: str, args: dict) -> str:
        """Execute an agent tool and return a JSON string."""
        from app.ml.agent_tools import (
            fetch_latest_sensor_data,
            list_user_farms,
            predict_disease_risk,
        )

        # ─── IRRIGATION ACTUATOR ─────────────────────────────────────────────
        if name == "toggle_irrigation_system":
            from app.database import _get_session_maker
            from sqlalchemy import text as sa_text

            target_farm_id  = str(args.get("farm_id", "")).strip()
            cmd             = str(args.get("command", "START")).strip().upper()
            explicit_dur    = args.get("duration_minutes")  # None = not user-specified

            if cmd not in ("START", "STOP"):
                return json.dumps({"error": f"Invalid command '{cmd}'. Must be START or STOP."})

            is_active = cmd == "START"

            db = _get_session_maker()()
            try:
                # Fetch farm including irrigation_method and area for calculations.
                row = db.execute(
                    sa_text(
                        "SELECT id, name, irrigation_status, irrigation_method, area_dunum "
                        "FROM farms WHERE id = CAST(:fid AS uuid)"
                    ),
                    {"fid": target_farm_id},
                ).fetchone()

                if row is None:
                    return json.dumps({"error": f"Farm '{target_farm_id}' not found."})

                db_farm_id    = str(row[0])
                db_farm_name  = str(row[1])
                db_irr_method = row[3]
                db_area_dunum = row[4]

                # ── Duration + flow rate: derive from latest irrigation recommendation
                # so every farm gets physically meaningful numbers.
                duration_mins  = DEFAULT_DURATION
                flow_rate_lpm  = 50.0   # fallback — overwritten below when data exists
                gross_mm_used  = None

                if is_active:
                    if explicit_dur is not None:
                        duration_mins = int(explicit_dur)
                    else:
                        try:
                            from app.models.irrigation import IrrigationRecommendation as _IrrigRec
                            from app.services.irrigation_service import IrrigationService as _IS
                            latest = (
                                db.query(_IrrigRec)
                                .filter(_IrrigRec.farm_id == row[0])
                                .order_by(_IrrigRec.created_at.desc())
                                .first()
                            )
                            if latest and latest.net_irrigation_mm and latest.net_irrigation_mm > 0:
                                eff           = _IS.get_irrigation_efficiency(db_irr_method)
                                gross_mm_used = latest.net_irrigation_mm / eff
                                duration_mins = _IS.estimate_duration_minutes(gross_mm_used, db_irr_method)
                                logger.info(
                                    "Dynamic duration for farm '%s': %.2f mm gross → %d min (%s)",
                                    db_farm_name, gross_mm_used, duration_mins, db_irr_method or "default",
                                )
                        except Exception as _de:
                            logger.warning("Dynamic duration fallback to %d min: %s", DEFAULT_DURATION, _de)

                    # Flow rate = total water volume / duration
                    # 1 mm over 1 dunum (1000 m²) = 1000 L  →  total_L = gross_mm * area_dunum * 1000 / 1000 = gross_mm * area_dunum
                    if gross_mm_used and db_area_dunum and db_area_dunum > 0 and duration_mins > 0:
                        total_liters = gross_mm_used * db_area_dunum * 1000 / 1000  # = gross_mm * area_dunum (L)
                        flow_rate_lpm = round(total_liters / duration_mins, 1)
                        logger.info(
                            "Flow rate for farm '%s': %.0f L / %d min = %.1f L/min",
                            db_farm_name, total_liters, duration_mins, flow_rate_lpm,
                        )
                else:
                    duration_mins = 0

                db.execute(
                    sa_text("UPDATE farms SET irrigation_status = :state WHERE id = CAST(:fid AS uuid)"),
                    {"state": is_active, "fid": db_farm_id},
                )
                db.commit()

            except Exception as exc:
                db.rollback()
                logger.error("toggle_irrigation DB error (farm=%s): %s", target_farm_id, exc)
                return json.dumps({"error": f"Database error: {exc}"})
            finally:
                db.close()

            log_to_dashboard_sync(
                f"💧 Agent action: irrigation {'STARTED' if is_active else 'STOPPED'} "
                f"for farm '{db_farm_name}'",
                "LOG",
            )

            if is_active:
                duration_secs = duration_mins * 60
                _schedule_shutoff_from_sync(db_farm_id, db_farm_name, duration_secs)
                log_to_dashboard_sync(
                    f"⏱ Auto-shutoff scheduled for '{db_farm_name}' in {duration_mins} minute(s).",
                    "LOG",
                )
                # Register in live telemetry tracker
                try:
                    from app.api.admin import register_irrigation_session
                    register_irrigation_session(db_farm_id, db_farm_name, duration_secs, flow_rate_lpm)
                except Exception as _te:
                    logger.warning("Telemetry registration failed: %s", _te)
                return json.dumps({
                    "status":           "success",
                    "farm_name":        db_farm_name,
                    "irrigation_state": True,
                    "message": (
                        f"Irrigation STARTED for '{db_farm_name}'. "
                        f"System will auto-close valves after {duration_mins} minute(s)."
                    ),
                    "duration_minutes": duration_mins,
                })
            else:
                # Deregister from live telemetry tracker
                try:
                    from app.api.admin import deregister_irrigation_session
                    deregister_irrigation_session(db_farm_id)
                except Exception as _te:
                    logger.warning("Telemetry deregistration failed: %s", _te)
                return json.dumps({
                    "status":           "success",
                    "farm_name":        db_farm_name,
                    "irrigation_state": False,
                    "message":          f"Irrigation STOPPED for '{db_farm_name}'.",
                })

        # ─── OTHER TOOLS ─────────────────────────────────────────────────────
        tool_map = {
            "fetch_latest_sensor_data": fetch_latest_sensor_data,
            "list_user_farms":          list_user_farms,
            "predict_disease_risk":     predict_disease_risk,
        }
        tool = tool_map.get(name)
        if tool is None:
            return json.dumps({"error": f"Unknown tool: {name}"})

        try:
            return tool(**args)
        except Exception as exc:
            return json.dumps({"error": str(exc)})

    def invoke(self, inputs: dict) -> dict:
        messages = [{"role": "system", "content": _SYSTEM_PROMPT}]

        # Inject prior conversation turns — validate ordering so Groq doesn't
        # reject with "first message must be user" or "consecutive same role".
        raw_history = [
            h for h in inputs.get("history", [])
            if h.get("role") in ("user", "assistant") and h.get("content")
        ]
        # Drop leading assistant turns (history must start with user after system)
        while raw_history and raw_history[0].get("role") != "user":
            raw_history = raw_history[1:]
        # Append history, skipping any consecutive same-role messages
        for hist in raw_history:
            if messages[-1].get("role") == hist["role"]:
                continue
            messages.append({"role": hist["role"], "content": str(hist["content"])})

        # Ensure the final turn before the new user message is not also user
        current_input = inputs.get("input", "")
        if messages[-1].get("role") == "user":
            # Merge into the last user turn instead of creating two consecutive user messages
            messages[-1]["content"] = messages[-1]["content"] + "\n\n" + current_input
        else:
            messages.append({"role": "user", "content": current_input})

        intermediate_steps = []

        # ── STOP bypass: detect stop intent directly and force the tool call.
        # The LLM sometimes says "stopping now" without actually calling the tool.
        # This bypass makes STOP deterministic — never trust the LLM for hardware commands.
        _STOP_INTENTS = {
            "stop", "stop it", "turn off", "halt", "shut down", "stop irrigation",
            "stop the irrigation", "turn off irrigation", "shut it off", "off",
            "kill it", "cancel", "stop now", "turn it off", "enough",
            "أوقف", "وقف", "إيقاف", "إيقاف الري",
        }

        # Strip context tags to get clean user intent
        _clean = re.sub(r'\[.*?\]', '', current_input, flags=re.DOTALL)
        _clean = re.sub(r'Active Farm ID\s*:.*', '', _clean, flags=re.IGNORECASE)
        _clean = re.sub(r'User ID\s*:.*', '', _clean, flags=re.IGNORECASE)
        _clean = re.sub(r'User question\s*:', '', _clean, flags=re.IGNORECASE)
        _clean_intent = _clean.strip().lower()

        _is_active = "active (currently irrigating)" in current_input.lower()

        if _clean_intent in _STOP_INTENTS and _is_active:
            farm_id_match = re.search(
                r'Active Farm ID\s*[:\s]+([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})',
                current_input,
                re.IGNORECASE,
            )
            if farm_id_match:
                stop_farm_id = farm_id_match.group(1)
                logger.info("Stop intent detected — forcing toggle_irrigation_system STOP for farm %s", stop_farm_id)
                log_to_dashboard_sync("🛑 Farmer requested STOP — executing irrigation STOP command.", "LOG")
                observation = self._call_tool("toggle_irrigation_system", {
                    "farm_id": stop_farm_id,
                    "command": "STOP",
                })
                ctx_name_match = re.search(r'\[Active Farm Name:\s*([^\]]+)\]', current_input)
                ctx_farm_name = ctx_name_match.group(1).strip() if ctx_name_match else "your farm"
                try:
                    obs_data = json.loads(observation)
                    farm_name = obs_data.get("farm_name") or ctx_farm_name
                except Exception:
                    farm_name = ctx_farm_name
                return {
                    "output": f"Irrigation stopped for **{farm_name}**.",
                    "intermediate_steps": [
                        (SimpleNamespace(tool="toggle_irrigation_system"), observation)
                    ],
                }

        # ── START bypass — two tiers:
        #   Tier 1: DIRECT COMMANDS — always trigger irrigation regardless of prior context.
        #           "start the irrigation" / "irrigate" are unambiguous commands on their own.
        #   Tier 2: AMBIGUOUS AFFIRMATIVES — "yes", "ok", etc. only trigger when the agent
        #           previously asked for consent (to avoid false positives).
        _DIRECT_START = {
            "start the irrigation", "start irrigation", "begin irrigation",
            "irrigate", "irrigate now", "turn on irrigation", "turn it on",
            "irrigate today", "start irrigating", "run irrigation",
            "شغّل الري", "ابدأ الري", "شغل", "ابدأ",
        }
        _AMBIGUOUS_AFFIRMATIVES = {
            "yes", "ok", "okay", "go", "proceed", "start", "start it",
            "go ahead", "do it", "sure", "yep", "yeah", "y", "please", "go on",
            "let's start", "lets start",
            "نعم", "تفضل", "حسناً",
        }
        # Phrases that indicate the agent was asking for irrigation consent
        _CONSENT_ASKS = (
            "should i proceed",
            "need your consent",
            "need your explicit consent",
            "would you like to proceed",
            "shall i start",
            "would you like me to start",
            "confirm",
        )
        prev_assistant_content = next(
            (m["content"] for m in reversed(messages) if m.get("role") == "assistant"),
            "",
        )
        prev_lower = prev_assistant_content.lower()
        agent_asked_for_consent = any(phrase in prev_lower for phrase in _CONSENT_ASKS)

        # Strip context tags / metadata injected by the backend and frontend
        clean_intent = re.sub(r'\[.*?\]', '', current_input)
        clean_intent = re.sub(r'Active Farm ID\s*:.*', '', clean_intent, flags=re.IGNORECASE)
        clean_intent = re.sub(r'User ID\s*:.*', '', clean_intent, flags=re.IGNORECASE)
        clean_intent = re.sub(r'User question\s*:', '', clean_intent, flags=re.IGNORECASE)
        clean_intent = clean_intent.strip().lower()

        # Combine: direct commands always fire; ambiguous affirmatives only fire with prior consent
        _is_start_intent = (
            clean_intent in _DIRECT_START
            or (clean_intent in _AMBIGUOUS_AFFIRMATIVES and agent_asked_for_consent)
        )

        if _is_start_intent:
            farm_id_match = re.search(
                r'Active Farm ID\s*[:\s]+([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})',
                current_input,
                re.IGNORECASE,
            )
            if farm_id_match:
                consent_farm_id = farm_id_match.group(1)
                logger.info(
                    "Consent detected — forcing toggle_irrigation_system START for farm %s",
                    consent_farm_id,
                )
                log_to_dashboard_sync(
                    "✅ Farmer confirmed consent — executing irrigation START command.",
                    "LOG",
                )
                observation = self._call_tool("toggle_irrigation_system", {
                    "farm_id": consent_farm_id,
                    "command": "START",
                })
                # Extract farm name from context tag as a reliable fallback
                ctx_name_match = re.search(
                    r'\[Active Farm Name:\s*([^\]]+)\]',
                    current_input,
                )
                ctx_farm_name = ctx_name_match.group(1).strip() if ctx_name_match else None

                try:
                    obs_data = json.loads(observation)
                    farm_name    = obs_data.get("farm_name") or ctx_farm_name or "your farm"
                    duration_min = obs_data.get("duration_minutes", DEFAULT_DURATION)
                    reply = (
                        f"Irrigation started for **{farm_name}**. "
                        f"The system will run for {duration_min} minutes "
                        f"and shut off automatically when the cycle completes."
                    )
                except Exception:
                    reply = f"Irrigation started successfully for **{ctx_farm_name or 'your farm'}**."

                return {
                    "output": reply,
                    "intermediate_steps": [
                        (SimpleNamespace(tool="toggle_irrigation_system"), observation)
                    ],
                }

        for _iteration in range(MAX_ITERATIONS):
            try:
                response = self._client.chat.completions.create(
                    model=MODEL_NAME,
                    messages=messages,
                    tools=_GROQ_TOOLS,
                    tool_choice="auto",
                    temperature=0,
                    max_tokens=2048,
                )
            except Exception as api_exc:
                err_str = str(api_exc)
                logger.error(
                    "Groq API error (model=%s iteration=%d): %s",
                    MODEL_NAME, _iteration, err_str,
                )
                # Retry with a lighter fallback model using only system + current input
                # (no history) so a bad sequence can never cause the fallback to fail too.
                try:
                    safe_messages = [
                        {"role": "system", "content": _SYSTEM_PROMPT},
                        {"role": "user",   "content": current_input},
                    ]
                    fallback = self._client.chat.completions.create(
                        model=FALLBACK_MODEL,
                        messages=safe_messages,
                        temperature=0,
                        max_tokens=1024,
                    )
                    fallback_text = (fallback.choices[0].message.content or "").strip()
                    if fallback_text:
                        logger.info("Fallback model succeeded for this request.")
                        return {"output": fallback_text, "intermediate_steps": intermediate_steps}
                except Exception as fb_exc:
                    logger.error("Fallback model (%s) also failed: %s", FALLBACK_MODEL, fb_exc)
                return {
                    "output": "I'm having trouble reaching the AI service right now. Please try again in a moment.",
                    "intermediate_steps": intermediate_steps,
                }

            msg = response.choices[0].message

            if msg.content:
                log_to_dashboard_sync(f"🧠 Agent Thought: {msg.content}", "LOG")

            # ── Append assistant turn to conversation ─────────────────────
            assistant_entry: dict = {"role": "assistant", "content": msg.content or ""}
            if msg.tool_calls:
                assistant_entry["tool_calls"] = [
                    {
                        "id":       tc.id,
                        "type":     "function",
                        "function": {
                            "name":      tc.function.name,
                            "arguments": tc.function.arguments,
                        },
                    }
                    for tc in msg.tool_calls
                ]
            messages.append(assistant_entry)

            # ── No tool calls → final answer ──────────────────────────────
            if not msg.tool_calls:
                log_to_dashboard_sync(
                    "📝 Agent finalized reasoning and replied to farmer.", "LOG"
                )
                return {
                    "output":             msg.content or "",
                    "intermediate_steps": intermediate_steps,
                }

            # ── Execute each requested tool ───────────────────────────────
            for tc in msg.tool_calls:
                fn_name = tc.function.name
                try:
                    fn_args = json.loads(tc.function.arguments)
                except (json.JSONDecodeError, TypeError):
                    fn_args = {}

                log_to_dashboard_sync(f"🤖 Agent invoking tool: '{fn_name}'", "LOG")
                if fn_args:
                    log_to_dashboard_sync(
                        f"📊 Parameters passed: {json.dumps(fn_args)}", "LOG"
                    )

                if fn_name == "toggle_irrigation_system":
                    cmd_label = (
                        "OPEN VALVES 💧"
                        if fn_args.get("command") == "START"
                        else "SHUT VALVES 💤"
                    )
                    log_to_dashboard_sync(
                        f"⚡ Agent executing hardware command '{cmd_label}' "
                        f"following farmer authorization.",
                        "LOG",
                    )

                observation = self._call_tool(fn_name, fn_args)

                log_to_dashboard_sync(
                    f"🔍 Tool '{fn_name}' returned observations successfully.", "LOG"
                )

                intermediate_steps.append(
                    (SimpleNamespace(tool=fn_name), observation)
                )

                messages.append({
                    "role":         "tool",
                    "tool_call_id": tc.id,
                    "content":      str(observation),
                })

        # Max iterations reached
        last = next(
            (m["content"] for m in reversed(messages) if m.get("role") == "assistant"),
            "I reached the maximum reasoning steps without a conclusive answer. "
            "Please try rephrasing your question.",
        )
        return {"output": last, "intermediate_steps": intermediate_steps}


# ─── Lazy singleton ───────────────────────────────────────────────────────────

_agent_executor = None
_agent_error: str = ""


def _build_agent():
    """Instantiate GroqAgentExecutor. Returns None on any failure; never raises."""
    global _agent_error

    try:
        groq_api_key = os.getenv("GROQ_API_KEY")
        if not groq_api_key:
            _agent_error = "GROQ_API_KEY is not set — add it to your .env file."
            logger.warning("AI Agent disabled — %s", _agent_error)
            return None

        executor = GroqAgentExecutor(groq_api_key=groq_api_key)
        logger.info(
            "HASAD GroqAgentExecutor ready — model: %s, tools: %s",
            MODEL_NAME,
            [t["function"]["name"] for t in _GROQ_TOOLS],
        )
        _agent_error = ""
        return executor

    except ImportError as exc:
        _agent_error = f"groq package not installed: {exc}"
        logger.warning("AI Agent disabled — %s", _agent_error)
        return None

    except Exception as exc:
        _agent_error = str(exc)
        logger.warning("AI Agent failed to initialise — degraded mode: %s", exc)
        return None


def get_agent_executor():
    """Return the singleton GroqAgentExecutor."""
    global _agent_executor
    if _agent_executor is None:
        _agent_executor = _build_agent()

    if _agent_executor is None:
        raise ValueError(
            f"AI Agent is currently unavailable. {_agent_error}".strip()
        )

    return _agent_executor