"""The article-evaluation agent: a single `evaluate` node, no retrieval step
needed since the draft and its source notes are both already in hand
(research.md §4). Built only on app/providers/llm.py (constitution Principle
III).
"""
from typing import TypedDict

from langgraph.graph import END, StateGraph
from pydantic import BaseModel

from app.providers.errors import describe_failure, require_structured
from app.providers.llm import get_chat_model


class _EvaluateResponse(BaseModel):
    coverage_gaps: list[str]
    unsupported_claims: list[str]
    overall_assessment: str
    # Quoted verbatim so app.articles.citations.uncited_claims can find each
    # one in the draft and check it for a citation deterministically.
    factual_claims: list[str] = []


class EvaluateState(TypedDict):
    notes_content: str
    article_title: str
    article_sections: list[dict]
    coverage_gaps: list[str] | None
    unsupported_claims: list[str] | None
    overall_assessment: str | None
    factual_claims: list[str] | None
    status: str  # "pending" | "complete" | "failed"
    error: str | None


def _build_prompt(state: EvaluateState) -> str:
    sections_text = "\n\n".join(f"## {s['heading']}\n{s['content']}" for s in state["article_sections"])
    return (
        "Compare this draft article against the researcher's own notes it was "
        "supposed to be built from. List any note topics that are missing from "
        "the draft (coverage_gaps) and any statements in the draft that are NOT "
        "supported by the notes (unsupported_claims). If you find none of either, "
        "return empty lists and say so plainly in overall_assessment — never "
        "leave overall_assessment ambiguous about whether issues were found. "
        "Separately, list every sentence in the draft that states a factual "
        "claim (factual_claims), quoted exactly as it appears in the draft — "
        "not paraphrased. Leave out transitions, headings, and statements of "
        "what the article will cover. Bracketed numbers like [1] are citations; "
        "you may omit them from the quote. Do not mention this list in "
        "overall_assessment, which is written for the author.\n\n"
        f"Notes:\n{state['notes_content']}\n\n"
        f"Draft title: {state['article_title']}\n\n"
        f"Draft sections:\n{sections_text}"
    )


async def evaluate_node(state: EvaluateState) -> EvaluateState:
    model = get_chat_model("evaluate")
    structured_model = model.with_structured_output(_EvaluateResponse)
    result: _EvaluateResponse = require_structured(
        await structured_model.ainvoke(_build_prompt(state))
    )
    return {
        **state,
        "coverage_gaps": result.coverage_gaps,
        "unsupported_claims": result.unsupported_claims,
        "overall_assessment": result.overall_assessment,
        "factual_claims": result.factual_claims,
        "status": "complete",
        "error": None,
    }


_evaluate_graph = None


def get_evaluate_graph():
    global _evaluate_graph
    if _evaluate_graph is None:
        graph = StateGraph(EvaluateState)
        graph.add_node("evaluate", evaluate_node)
        graph.set_entry_point("evaluate")
        graph.add_edge("evaluate", END)
        _evaluate_graph = graph.compile()
    return _evaluate_graph


async def run_article_evaluator(
    notes_content: str, article_title: str, article_sections: list[dict]
) -> EvaluateState:
    """Never raises for a model failure — returns status="failed" so the
    caller can respond 502, leaving any existing evaluation_report untouched
    (FR-015)."""
    initial_state: EvaluateState = {
        "notes_content": notes_content,
        "article_title": article_title,
        "article_sections": article_sections,
        "coverage_gaps": None,
        "unsupported_claims": None,
        "overall_assessment": None,
        "factual_claims": None,
        "status": "pending",
        "error": None,
    }
    try:
        return await get_evaluate_graph().ainvoke(initial_state)
    except Exception as exc:  # noqa: BLE001
        return {**initial_state, "status": "failed", "error": describe_failure(exc, "evaluate")}
