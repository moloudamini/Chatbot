import logging
from typing import Optional
from uuid import uuid4
from fastapi import APIRouter, Form, HTTPException
from fastapi.responses import StreamingResponse
from app.services.chat import stream_chat

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api",
    tags=["chat"],
)


# Create message
@router.post("/chat")
async def chat(message: str = Form(...), thread_id: Optional[str] | None = Form(None)):
    try:
        if not thread_id:
            thread_id = str(uuid4)
        return StreamingResponse(
            stream_chat(message, thread_id), media_type="text/event-stream"
        )
    except Exception as e:
        logger.error(f"Error processing message: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to process the message.")
