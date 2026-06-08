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
"""

import json
import logging
import os
from types import SimpleNamespace

logger = logging.getLogger(__name__)

def log_to_dashboard_sync(message: str, log_type: str = "LOG"):
    """Safely streams logs from the sync Agent loop to the async Admin Dashboard WebSocket"""
    import asyncio
    from app.api.admin import log_to_admin
    try:
        loop = asyncio.get_event_loop()
        if loop.is_running():
            loop.create_task(log_to_admin(message, log_type))
        else:
            loop.run_until_complete(log_to_admin(message, log_type))
    except Exception:
        pass


MAX_ITERATIONS = 6
MODEL_NAME = "llama-3.3-70b-versatile"

# ─── HASAD system context ─────────────────────────────────────────────────────

_SYSTEM_PROMPT = (
    "You are HASAD AI — a smart farming assistant for Jordanian farmers. "
    "You are knowledgeable, friendly, and practical.\n\n"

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

    # ── Irrigation actuator permission gate ────────────────────────────────────
    "IRRIGATION ACTUATOR — MANDATORY PERMISSION GATE:\n"
    "You are FORBIDDEN from calling toggle_irrigation_system autonomously.\n"
    "Even if the sensor data and ML model clearly indicate irrigation is needed, "
    "you MUST follow this exact two-step process:\n\n"
    "  STEP 1 — EXPLAIN AND ASK:\n"
    "    After analysing sensor data and/or disease risk, if you determine irrigation "
    "is necessary, you must:\n"
    "    a) Explain WHY irrigation is needed (cite the specific readings: ET₀, soil "
    "moisture deficit, temperature, crop stage, risk level, etc.).\n"
    "    b) End your message with this exact question: "
    "'I recommend starting the irrigation. Should I proceed?'\n"
    "    Do NOT call toggle_irrigation_system in this turn.\n\n"
    "  STEP 2 — CONSENT CHECK (treat the user reply as an Observation):\n"
    "    The user's next message is an Observation that either grants or denies consent.\n"
    "    • If the user's message is 'Yes', 'Proceed', 'Approved', 'نعم', 'تفضل', "
    "or any clear affirmative → ONLY THEN call toggle_irrigation_system.\n"
    "    • If the user's message is anything else (question, hesitation, 'No', 'Wait') "
    "→ do NOT call the tool; respond accordingly.\n\n"
    "    This two-step gate applies to STOP commands as well: explain why stopping "
    "is appropriate, ask 'Should I stop the irrigation?', then wait for consent.\n\n"

    # ── Crop reference table ───────────────────────────────────────────────────
    "REFERENCE — Optimal ranges for Jordanian crops:\n"
    "┌─────────────────┬──────────────┬──────────────┬─────────────────────────────┐\n"
    "│ Crop            │ Temp (°C)    │ Humidity (%) │ Key stress notes             │\n"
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
                        "description": (
                            "Air temperature in °C. "
                            "Omit to use the Jordan semi-arid default (25°C)."
                        ),
                    },
                    "humidity": {
                        "type": "number",
                        "description": (
                            "Relative humidity as a percentage (0-100). "
                            "Omit to use the Jordan semi-arid default (55%)."
                        ),
                    },
                    "soil_moisture": {
                        "type": "number",
                        "description": (
                            "Soil moisture as a percentage (0-100). "
                            "Omit to use the Jordan semi-arid default (40%)."
                        ),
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
                "Starts or stops the physical irrigation system for a farm by updating its "
                "irrigation_status in the database. "
                "⚠ CRITICAL: This tool modifies real farm equipment state. "
                "You MUST NOT call this tool unless the user's most recent message explicitly "
                "grants consent ('Yes', 'Proceed', 'Approved', or equivalent affirmative). "
                "Always explain your reasoning and ask for permission BEFORE calling this tool."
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
                },
                "required": ["farm_id", "command"],
            },
        },
    },
]


# ─── Agent executor ───────────────────────────────────────────────────────────

class GroqAgentExecutor:
    """
    Minimal tool-calling agent built directly on the Groq SDK.

    Exposes .invoke({"input": str}) → {"output": str, "intermediate_steps": list}
    so the existing /api/v1/agent/chat route works without modification.
    """

    def __init__(self, groq_api_key: str):
        from groq import Groq  # already installed — no new dependency
        self._client = Groq(api_key=groq_api_key)

    # ------------------------------------------------------------------
    def _call_tool(self, name: str, args: dict) -> str:
        """Execute an agent tool and return a JSON string."""
        from app.ml.agent_tools import (
            fetch_latest_sensor_data,
            list_user_farms,
            predict_disease_risk,
            toggle_irrigation_system,
        )

        tool_map = {
            "fetch_latest_sensor_data":  fetch_latest_sensor_data,
            "list_user_farms":           list_user_farms,
            "predict_disease_risk":      predict_disease_risk,
            "toggle_irrigation_system":  toggle_irrigation_system,
        }
        tool = tool_map.get(name)
        if tool is None:
            return json.dumps({"error": f"Unknown tool: {name}"})

        try:
            return tool(**args)
        except Exception as exc:
            return json.dumps({"error": str(exc)})

    # ------------------------------------------------------------------
    def invoke(self, inputs: dict) -> dict:
        """
        Run the agent loop and return the final answer.

        Parameters
        ----------
        inputs : {"input": str}   — the user's question (farm_id prepended by caller)

        Returns
        -------
        {
            "output"             : str,
            "intermediate_steps" : list of (SimpleNamespace(tool=name), observation)
        }
        The intermediate_steps format is compatible with the tool-badge extraction
        code in api/agent.py.
        """
        messages = [
            {"role": "system", "content": _SYSTEM_PROMPT},
            {"role": "user",   "content": inputs.get("input", "")},
        ]
        intermediate_steps = []

        for _iteration in range(MAX_ITERATIONS):
            response = self._client.chat.completions.create(
                model=MODEL_NAME,
                messages=messages,
                tools=_GROQ_TOOLS,
                tool_choice="auto",
                temperature=0,
                max_tokens=1536,
            )

            msg = response.choices[0].message
# 🚀 LIVE STREAM TO DASHBOARD: Log the agent's thoughts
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
                log_to_dashboard_sync("📝 Agent finalized reasoning and replied to farmer.", "LOG")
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

                # 🚀 LIVE STREAM TO DASHBOARD: Log tool choices
                log_to_dashboard_sync(f"🤖 Agent invoking tool: '{fn_name}'", "LOG")
                if fn_args:
                    log_to_dashboard_sync(f"📊 Parameters passed: {json.dumps(fn_args)}", "LOG")

                # 🚀 HUMAN-IN-THE-LOOP INTERCEPTION
                if fn_name == "toggle_irrigation_system":
                    log_to_dashboard_sync(f"⚠️ PAUSED: '{fn_name}' intercepted. Awaiting Admin confirmation...", "LOG")
                    
                    # Pop up the authorization card on your Admin Dashboard screen!
                    log_to_dashboard_sync({
                        "action": f"Toggle Irrigation ({fn_args.get('command', 'START')})",
                        "farm_id": "hakama" if "hakama" in str(inputs.get("input", "")) else "maan"
                    }, "APPROVAL_REQUIRED")
                    
                    return {
                        "output": "I am recommending a change to the irrigation status, but this action requires administrator approval via the control panel.",
                        "intermediate_steps": intermediate_steps
                    }

                # Execute regular data tools normally
                observation = self._call_tool(fn_name, fn_args)

                # 🚀 LIVE STREAM TO DASHBOARD: Send output back to your dashboard matrix
                log_to_dashboard_sync(f"🔍 Tool '{fn_name}' returned observations successfully.", "LOG")

                intermediate_steps.append(
                    (SimpleNamespace(tool=fn_name), observation)
                )

                messages.append({
                    "role":         "tool",
                    "tool_call_id": tc.id,
                    "content":      str(observation),
                })

        # Max iterations reached — return whatever the last assistant said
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
    """
    Instantiate GroqAgentExecutor.  Returns None on any failure; never raises.
    """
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
    """
    Return the singleton GroqAgentExecutor.

    Raises ValueError if unavailable — caught by the API route as HTTP 503
    so every other endpoint (login, farms, weather…) stays unaffected.
    """
    global _agent_executor
    if _agent_executor is None:
        _agent_executor = _build_agent()

    if _agent_executor is None:
        raise ValueError(
            f"AI Agent is currently unavailable. {_agent_error}".strip()
        )

    return _agent_executor
