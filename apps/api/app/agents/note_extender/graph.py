"""The note-extender agent: a single `generate` node (research.md §4) — unlike
the explainer, extending a note passage needs no retrieval step, since the
note's own text is already in hand. Built only on app/providers/llm.py
(constitution Principle III), never a vendor SDK directly.
"""
import uuid
from typing import TypedDict

from langgraph.graph import END, StateGraph

from app.providers.errors import describe_failure
from app.providers.llm import get_chat_model


class NoteExtenderState(TypedDict):
    note_id: str
    selected_passage: str
    surrounding_context: str
    suggestion: str | None
    status: str  # "pending" | "complete" | "failed"
    error: str | None


def _build_prompt(state: NoteExtenderState) -> str:
    return (
        "You are helping a researcher extend their own notes. Continue directly "
        "from the end of the selected passage, in the same voice, without "
        "repeating it. Return only the continuation text, nothing else.\n\n"
        f"Full note so far:\n{state['surrounding_context']}\n\n"
        f"Passage to extend:\n{state['selected_passage']}"
    )


async def generate_node(state: NoteExtenderState) -> NoteExtenderState:
    model = get_chat_model("extend")
    response = await model.ainvoke(_build_prompt(state))
    suggestion = response.content if hasattr(response, "content") else str(response)
    return {**state, "suggestion": suggestion, "status": "complete", "error": None}


_compiled_graph = None


def get_note_extender_graph():
    global _compiled_graph
    if _compiled_graph is None:
        graph = StateGraph(NoteExtenderState)
        graph.add_node("generate", generate_node)
        graph.set_entry_point("generate")
        graph.add_edge("generate", END)
        _compiled_graph = graph.compile()
    return _compiled_graph


async def run_note_extender(
    note_id: uuid.UUID, selected_passage: str, surrounding_context: str
) -> NoteExtenderState:
    """Entry point the notes route calls. Never raises for a model failure —
    returns status="failed" so the caller can respond 502 without crashing
    the request (FR-011)."""
    initial_state: NoteExtenderState = {
        "note_id": str(note_id),
        "selected_passage": selected_passage,
        "surrounding_context": surrounding_context,
        "suggestion": None,
        "status": "pending",
        "error": None,
    }
    try:
        return await get_note_extender_graph().ainvoke(initial_state)
    except Exception as exc:  # noqa: BLE001 - any node failure surfaces as a failed extend
        return {**initial_state, "status": "failed", "error": describe_failure(exc, "extend")}
