from pydantic import BaseModel
from typing import TypedDict, Annotated, List
from langgraph.graph import add_messages


class ChatRequest(BaseModel):
    message: str


class ChatState(TypedDict):
    messages: Annotated[List, add_messages]
