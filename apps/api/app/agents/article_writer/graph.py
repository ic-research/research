"""The notes-to-article agent: two small graphs sharing one module since they
are the same capability at two granularities — `generate` (full draft from
notes) and `revise_section` (one section, given the rest of the article for
context). Neither needs a retrieval step: the input (the document's notes) is
already fully in hand (research.md §3). Built only on app/providers/llm.py
(constitution Principle III).
"""
from typing import TypedDict

from langgraph.graph import END, StateGraph
from pydantic import BaseModel

from app.providers.errors import describe_failure, require_structured
from app.providers.llm import get_chat_model


class _SectionOutput(BaseModel):
    heading: str
    content: str


class _GenerateResponse(BaseModel):
    title: str
    sections: list[_SectionOutput]


class GenerateState(TypedDict):
    notes_content: str
    title: str | None
    sections: list[dict] | None
    status: str  # "pending" | "complete" | "failed"
    error: str | None


async def generate_node(state: GenerateState) -> GenerateState:
    model = get_chat_model("writing")
    structured_model = model.with_structured_output(_GenerateResponse)
    prompt = (
        "Turn the following research notes into a structured draft article for "
        "someone learning the topic. Produce a clear title and a small number of "
        "ordered sections, each with a heading and body content. Ground every "
        "claim in the notes below — do not introduce material the notes don't "
        "support.\n\n"
        f"Notes:\n{state['notes_content']}"
    )
    result: _GenerateResponse = require_structured(await structured_model.ainvoke(prompt))
    return {
        **state,
        "title": result.title,
        "sections": [s.model_dump() for s in result.sections],
        "status": "complete",
        "error": None,
    }


_generate_graph = None


def get_generate_graph():
    global _generate_graph
    if _generate_graph is None:
        graph = StateGraph(GenerateState)
        graph.add_node("generate", generate_node)
        graph.set_entry_point("generate")
        graph.add_edge("generate", END)
        _generate_graph = graph.compile()
    return _generate_graph


async def run_article_writer(notes_content: str) -> GenerateState:
    """Never raises for a model failure — returns status="failed" so the
    caller can respond 502 without crashing the request (FR-015)."""
    initial_state: GenerateState = {
        "notes_content": notes_content,
        "title": None,
        "sections": None,
        "status": "pending",
        "error": None,
    }
    try:
        return await get_generate_graph().ainvoke(initial_state)
    except Exception as exc:  # noqa: BLE001 - any node failure surfaces as a failed generation
        return {**initial_state, "status": "failed", "error": describe_failure(exc, "writing")}


class ReviseSectionState(TypedDict):
    notes_content: str
    article_title: str
    article_sections: list[dict]
    section_index: int
    instruction: str | None
    section: dict | None
    status: str  # "pending" | "complete" | "failed"
    error: str | None


def _build_revise_prompt(state: ReviseSectionState) -> str:
    target = state["article_sections"][state["section_index"]]
    other_sections = "\n\n".join(
        f"## {s['heading']}\n{s['content']}"
        for i, s in enumerate(state["article_sections"])
        if i != state["section_index"]
    )
    instruction_line = (
        f"\n\nThe researcher's instruction: {state['instruction']}" if state.get("instruction") else ""
    )
    return (
        "Revise ONE section of a draft article so it stays consistent with the "
        "rest of the article and grounded in the notes below. Return only the "
        "replacement heading and content for this one section.\n\n"
        f"Full notes:\n{state['notes_content']}\n\n"
        f"Article title: {state['article_title']}\n\n"
        f"Other sections, for context only (do not repeat them):\n{other_sections}\n\n"
        f"Section to revise:\nheading: {target['heading']}\ncontent: {target['content']}"
        f"{instruction_line}"
    )


async def revise_section_node(state: ReviseSectionState) -> ReviseSectionState:
    model = get_chat_model("writing")
    structured_model = model.with_structured_output(_SectionOutput)
    result: _SectionOutput = require_structured(
        await structured_model.ainvoke(_build_revise_prompt(state))
    )
    return {**state, "section": result.model_dump(), "status": "complete", "error": None}


_revise_section_graph = None


def get_revise_section_graph():
    global _revise_section_graph
    if _revise_section_graph is None:
        graph = StateGraph(ReviseSectionState)
        graph.add_node("revise", revise_section_node)
        graph.set_entry_point("revise")
        graph.add_edge("revise", END)
        _revise_section_graph = graph.compile()
    return _revise_section_graph


async def run_revise_section(
    notes_content: str,
    article_title: str,
    article_sections: list[dict],
    section_index: int,
    instruction: str | None,
) -> ReviseSectionState:
    """Never raises for a model failure — returns status="failed" so the
    caller can respond 502 leaving `sections` untouched (FR-013, FR-015)."""
    initial_state: ReviseSectionState = {
        "notes_content": notes_content,
        "article_title": article_title,
        "article_sections": article_sections,
        "section_index": section_index,
        "instruction": instruction,
        "section": None,
        "status": "pending",
        "error": None,
    }
    try:
        return await get_revise_section_graph().ainvoke(initial_state)
    except Exception as exc:  # noqa: BLE001
        return {**initial_state, "status": "failed", "error": describe_failure(exc, "writing")}
