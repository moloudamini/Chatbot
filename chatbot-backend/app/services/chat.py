import json
import re
import aiosqlite
from typing import AsyncGenerator, List, Optional
from langchain_ollama import ChatOllama
from langchain_core.messages import AIMessageChunk, HumanMessage, BaseMessage
from langgraph.graph import START, END, StateGraph
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from langchain_tavily import TavilyResearch
from langgraph.prebuilt import ToolNode
from app.models.chat import ChatState


_llm: Optional[ChatOllama] = None
_tools = None
_graph = None

conn = aiosqlite.connect("checkpoint.sqlite", check_same_thread=False)

_checkpointer = AsyncSqliteSaver(conn=conn)


def get_llm():
    global _llm
    if _llm is None:
        _llm = ChatOllama(model="llama3.1")
    return _llm


def get_tools():
    global _tools
    if _tools is None:
        _tools = [TavilyResearch(max_results=4)]
    return _tools


def get_llm_with_tools():
    return get_llm().bind_tools(get_tools())


def get_graph():
    global _graph

    if _graph is None:
        graph = StateGraph(ChatState)

        graph.add_node("model", model_node)
        graph.add_node("tool", ToolNode(get_tools()))

        graph.add_edge(START, "model")
        graph.add_conditional_edges("model", tool_router)
        graph.add_edge("tool", "model")

        _graph = graph.compile(checkpointer=_checkpointer)

    return _graph


# -------------------------
# GRAPH LOGIC
# -------------------------
async def model_node(state: ChatState):
    llm = get_llm_with_tools()
    response = await llm.ainvoke(state["messages"])
    return {"messages": [response]}


def tool_router(state: ChatState):
    last_msg: BaseMessage = state["messages"][-1]

    if getattr(last_msg, "tool_calls", None):
        return "tool"

    return END


# -------------------------
# INPUT PREPROCESSING
# -------------------------
def preprocess_input(user_input: str) -> str:
    user_input = user_input.strip()
    user_input = re.sub(r"[^\w\s@#\-+*/]", "", user_input)
    return user_input


# -------------------------
# HELPERS
# -------------------------
def sse(data: dict) -> str:
    """Safe SSE formatter"""
    return f"data: {json.dumps(data, ensure_ascii=False)}\n\n"


def extract_urls(tool_output) -> List[str]:
    if not isinstance(tool_output, list):
        return []

    return [
        item.get("url")
        for item in tool_output
        if isinstance(item, dict) and item.get("url")
    ]


# -------------------------
# MAIN STREAM
# -------------------------
async def stream_chat(user_input: str, thread_id: str) -> AsyncGenerator[str, None]:

    graph = get_graph()
    message = preprocess_input(user_input)

    config = {"configurable": {"thread_id": thread_id}}

    yield sse({"type": "start"})

    try:
        events = graph.astream_events(
            {"messages": [HumanMessage(content=message)]},
            version="v2",
            config=config,
        )

        async for event in events:
            event_type = event["event"]

            # -------------------------
            # STREAM TOKENS
            # -------------------------
            if event_type == "on_chat_model_stream":
                chunk = event["data"]["chunk"]

                if isinstance(chunk, AIMessageChunk) and chunk.content:
                    yield sse({"type": "content", "content": chunk.content})

            # -------------------------
            # MODEL FINISHED (detect tool)
            # -------------------------
            elif event_type == "on_chat_model_end":
                output = event["data"]["output"]

                tool_calls = getattr(output, "tool_calls", [])

                for call in tool_calls:
                    if call.get("name") == "tavily_research":
                        query = call.get("args", {}).get("input", "")

                        yield sse({"type": "search_start", "query": query})

            # -------------------------
            # TOOL RESULT
            # -------------------------
            elif event_type == "on_tool_end" and event.get("name") == "tavily_research":
                urls = extract_urls(event["data"]["output"])

                yield sse({"type": "search_results", "urls": urls})

    except Exception as e:
        yield sse({"type": "error", "error": str(e)})

    finally:
        yield sse({"type": "end"})
