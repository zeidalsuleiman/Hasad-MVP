"""
POST /api/v1/agent/chat

Executes the HASAD multi-step AI Agent for a given farm and user question.
The agent may call fetch_latest_sensor_data and/or predict_disease_risk
before composing its final answer.
"""

import logging
from typing import Dict, List

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import UUID4, BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.database import get_db
from app.models.user import User
from app.services.agent_service import get_agent_executor
from app.services.farm_service import FarmService

logger = logging.getLogger(__name__)
router = APIRouter()


# ─── Schemas ──────────────────────────────────────────────────────────────────

class AgentChatRequest(BaseModel):
    farm_id: UUID4 = Field(..., description="UUID of the farm to query")
    user_input: str = Field(
        ...,
        min_length=1,
        max_length=2000,
        description="Natural-language question or instruction for the agent",
        examples=["Is my farm at risk of disease today?"],
    )
    conversation_history: List[Dict[str, str]] = Field(
        default=[],
        description=(
            "Recent conversation turns in {role, content} format. "
            "Pass the last 4-6 messages so the agent can resolve 'yes/no' "
            "replies back to the action it proposed in a prior turn."
        ),
    )


# Human-readable labels sent to the frontend for badge display.
_TOOL_LABELS: dict[str, str] = {
    "list_user_farms":          "Listed Farms",
    "fetch_latest_sensor_data": "Checked Sensor Data",
    "predict_disease_risk":     "Ran ML Model",
}


class AgentChatResponse(BaseModel):
    output: str = Field(..., description="Agent's final answer")
    farm_id: str = Field(..., description="Farm UUID that was queried")
    tools_used: List[str] = Field(
        default=[],
        description="Human-readable labels for each tool the agent invoked",
    )


# ─── Route ────────────────────────────────────────────────────────────────────

@router.post(
    "/chat",
    response_model=AgentChatResponse,
    summary="Run the HASAD AI Agent",
    description=(
        "Sends the user's question to the HASAD multi-step AI Agent. "
        "The agent fetches live sensor data and runs the disease-risk ML model "
        "as needed, then returns a data-grounded agricultural recommendation."
    ),
)
def agent_chat(
    request: AgentChatRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # ── Ownership check ───────────────────────────────────────────────────────
    farm = FarmService.get_farm_by_id(db, str(request.farm_id))
    FarmService.check_ownership(farm, str(current_user.id))

    # ── Resolve agent executor (may raise if API key is missing) ─────────────
    try:
        agent_executor = get_agent_executor()
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        )

    # ── Build the agent input ─────────────────────────────────────────────────
    # Active Farm ID and User ID are injected so the agent can pass them directly
    # to tools without the user having to repeat them.
    full_input = (
        f"Active Farm ID: {request.farm_id}\n"
        f"User ID: {current_user.id}\n\n"
        f"User question: {request.user_input}"
    )

    # ── Execute ───────────────────────────────────────────────────────────────
    try:
        result = agent_executor.invoke({
            "input": full_input,
            "history": request.conversation_history,
        })
    except Exception as exc:
        logger.error(
            "Agent execution failed for farm %s (user %s): %s",
            request.farm_id, current_user.id, exc,
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Agent execution failed: {exc}",
        )

    # Collect the unique tool names the agent invoked, preserving order.
    seen: set[str] = set()
    tools_used: List[str] = []
    for action, _observation in result.get("intermediate_steps", []):
        raw_name = getattr(action, "tool", None)
        if raw_name and raw_name not in seen:
            seen.add(raw_name)
            tools_used.append(_TOOL_LABELS.get(raw_name, raw_name))

    return AgentChatResponse(
        output=result.get("output", ""),
        farm_id=str(request.farm_id),
        tools_used=tools_used,
    )
