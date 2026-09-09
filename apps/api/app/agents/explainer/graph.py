"""The concept-explainer agent: retrieve -> generate -> format (platform
research.md §2 in this feature's research.md — top-5 retrieval, model-reported
citations). A composable LangGraph graph with explicit state (constitution
Principle IV), built only from the provider factories in app/providers/
(Principle III) — never a vendor SDK directly.
"""
import base64
import uuid
from typing import TypedDict

from langchain_core.messages import HumanMessage
from langgraph.graph import END, StateGraph
from pydantic import BaseModel

from app.db.qdrant import get_qdrant_client
from app.providers.embeddings import get_embeddings
from app.providers.llm import get_chat_model

TOP_K = 5
IMAGE_ONLY_QUESTION = "Explain the attached excerpt from the paper."
_IMAGE_RETRIEVAL_QUERY = "diagram figure equation table illustration formula"


class RetrievedChunk(TypedDict):
    id: str
    text: str
    source_locator: str


class ExplainerImage(TypedDict):
    base64: str
    media_type: str


class ExplainerState(TypedDict):
    document_id: str
    question: str
    selected_text: str | None
    images: list[ExplainerImage]
    retrieved_chunks: list[RetrievedChunk]
    answer: str | None
    cited_indices: list[int]  # raw model output; format_node resolves these to ids
    cited_chunk_ids: list[str]
    status: str  # "pending" | "complete" | "failed"
    error: str | None


class _ExplanationResponse(BaseModel):
    answer: str
    cited_indices: list[int]  # 1-based indices into the retrieved_chunks list


def _query_text(state: ExplainerState) -> str:
    question = state["question"] or _IMAGE_RETRIEVAL_QUERY
    if state.get("selected_text"):
        return f"{state['selected_text']}\n\n{question}"
    return question


async def retrieve_node(state: ExplainerState) -> ExplainerState:
    """Embeds the question/selection and queries Qdrant filtered by document_id
    (platform research.md §3) — this filter is what makes FR-009/FR-015's
    per-document scoping structural, not just a prompt instruction."""
    from qdrant_client.models import FieldCondition, Filter, MatchValue

    from app.config import get_settings

    embeddings = get_embeddings()
    vector = embeddings.embed_query(_query_text(state))

    client = get_qdrant_client()
    results = client.query_points(
        collection_name=get_settings().qdrant_collection,
        query=vector,
        query_filter=Filter(
            must=[FieldCondition(key="document_id", match=MatchValue(value=state["document_id"]))]
        ),
        limit=TOP_K,
    ).points

    retrieved: list[RetrievedChunk] = [
        {
            "id": str(point.id),
            "text": point.payload.get("text", ""),
            "source_locator": point.payload.get("source_locator", ""),
        }
        for point in results
    ]
    return {**state, "retrieved_chunks": retrieved}


def _build_prompt(state: ExplainerState) -> str:
    context_lines = [
        f"[{i + 1}] ({chunk['source_locator']}) {chunk['text']}"
        for i, chunk in enumerate(state["retrieved_chunks"])
    ]
    context = "\n\n".join(context_lines) if context_lines else "(no matching passages found)"

    selection_line = f'The user selected this passage: "{state["selected_text"]}"\n\n' if state.get(
        "selected_text"
    ) else ""
    image_line = (
        f"The user attached {len(state['images'])} image(s) of figures, equations, "
        "or excerpts from the paper. Read every image and use them together; "
        "use the passages when they help.\n\n"
        if state.get("images")
        else ""
    )

    return (
        "You are explaining a concept from a research paper. Answer using ONLY the "
        "numbered passages below and any attached images; if they don't cover the "
        "question, say so plainly. "
        "Write mathematics in Markdown the way editors like Cursor do: "
        "$...$ for inline math (single line) and $$...$$ on their own lines "
        "for display equations. Never put a lone $ on its own line, and never "
        "wrap TeX in square brackets.\n\n"
        "Report which passage numbers you actually relied on.\n\n"
        f"{image_line}"
        f"{selection_line}"
        f"Question: {state['question']}\n\n"
        f"Passages:\n{context}"
    )


async def generate_node(state: ExplainerState) -> ExplainerState:
    model = get_chat_model()
    structured_model = model.with_structured_output(_ExplanationResponse)
    prompt = _build_prompt(state)
    images = state.get("images") or []
    if images:
        content: list[dict] = [{"type": "text", "text": prompt}]
        for image in images:
            media_type = image.get("media_type") or "image/png"
            content.append(
                {
                    "type": "image_url",
                    "image_url": {"url": f"data:{media_type};base64,{image['base64']}"},
                }
            )
        result = await structured_model.ainvoke([HumanMessage(content=content)])
    else:
        result = await structured_model.ainvoke(prompt)
    return {**state, "answer": result.answer, "cited_indices": result.cited_indices}


async def format_node(state: ExplainerState) -> ExplainerState:
    cited_indices = state.get("cited_indices", [])
    chunks = state["retrieved_chunks"]
    cited_chunk_ids = [
        chunks[i - 1]["id"] for i in cited_indices if 1 <= i <= len(chunks)
    ]
    return {
        **state,
        "cited_chunk_ids": cited_chunk_ids,
        "status": "complete",
        "error": None,
    }


_compiled_graph = None


def get_explainer_graph():
    global _compiled_graph
    if _compiled_graph is None:
        graph = StateGraph(ExplainerState)
        graph.add_node("retrieve", retrieve_node)
        graph.add_node("generate", generate_node)
        graph.add_node("format", format_node)
        graph.set_entry_point("retrieve")
        graph.add_edge("retrieve", "generate")
        graph.add_edge("generate", "format")
        graph.add_edge("format", END)
        _compiled_graph = graph.compile()
    return _compiled_graph


async def run_explainer(
    document_id: uuid.UUID,
    question: str,
    selected_text: str | None,
    *,
    images: list[tuple[bytes, str]] | None = None,
) -> ExplainerState:
    """Entry point the chat route calls. Never raises for a model/retrieval
    failure — returns status="failed" so the caller can persist that state
    (FR-011/FR-019) instead of crashing the request."""
    packed: list[ExplainerImage] = [
        {"base64": base64.b64encode(raw).decode("ascii"), "media_type": media_type}
        for raw, media_type in (images or [])
    ]
    initial_state: ExplainerState = {
        "document_id": str(document_id),
        "question": question,
        "selected_text": selected_text,
        "images": packed,
        "retrieved_chunks": [],
        "answer": None,
        "cited_indices": [],
        "cited_chunk_ids": [],
        "status": "pending",
        "error": None,
    }
    try:
        return await get_explainer_graph().ainvoke(initial_state)
    except Exception as exc:  # noqa: BLE001 - any node failure surfaces as a failed turn
        return {**initial_state, "status": "failed", "error": str(exc)}
