"""Integration test proving the explainer's retrieval step scopes strictly to
the requested document (FR-009, FR-015) — asserts the Qdrant filter/query shape
and which points are considered, never LLM wording (Principle VI)."""
import uuid
from unittest.mock import MagicMock, patch

from qdrant_client.models import FieldCondition, Filter, MatchValue


def _fake_point(point_id, document_id, text):
    point = MagicMock()
    point.id = point_id
    point.payload = {"document_id": document_id, "source_locator": "p.1", "text": text}
    return point


async def test_retrieve_only_returns_chunks_for_the_requested_document():
    from app.agents.explainer.graph import retrieve_node

    doc_a = str(uuid.uuid4())
    doc_b = str(uuid.uuid4())
    a_chunk_id = str(uuid.uuid4())

    fake_client = MagicMock()
    fake_query_result = MagicMock()
    # A real Qdrant server would honor the filter itself and never return doc_b's
    # points; this fake asserts the *filter we send* is correct, then simulates
    # a compliant server response containing only doc_a's chunk.
    fake_query_result.points = [_fake_point(a_chunk_id, doc_a, "Content unique to document A.")]
    fake_client.query_points.return_value = fake_query_result

    with (
        patch("app.agents.explainer.graph.get_qdrant_client", return_value=fake_client),
        patch(
            "app.agents.explainer.graph.get_embeddings",
            return_value=MagicMock(embed_query=MagicMock(return_value=[0.1, 0.2, 0.3])),
        ),
    ):
        state = {
            "document_id": doc_a,
            "document_ids": [doc_a],
            "focused_document_id": None,
            "question": "What does this paper say?",
            "selected_text": None,
        }
        result = await retrieve_node(state)

    _, kwargs = fake_client.query_points.call_args
    expected_filter = Filter(must=[FieldCondition(key="document_id", match=MatchValue(value=doc_a))])
    assert kwargs["query_filter"] == expected_filter
    assert kwargs["query_filter"] != Filter(
        must=[FieldCondition(key="document_id", match=MatchValue(value=doc_b))]
    )

    assert len(result["retrieved_chunks"]) == 1
    assert result["retrieved_chunks"][0]["id"] == a_chunk_id
    assert result["retrieved_chunks"][0]["text"] == "Content unique to document A."


async def test_run_explainer_marks_failed_on_retrieval_error(monkeypatch):
    from app.agents.explainer import graph as graph_module

    async def failing_retrieve(state):
        raise RuntimeError("Qdrant unavailable")

    monkeypatch.setattr(graph_module, "retrieve_node", failing_retrieve)
    graph_module._compiled_graph = None  # force rebuild with the patched node

    result = await graph_module.run_explainer(uuid.uuid4(), "question", None)

    assert result["status"] == "failed"
    assert result["error"]

    graph_module._compiled_graph = None  # don't leak the patched graph to other tests
