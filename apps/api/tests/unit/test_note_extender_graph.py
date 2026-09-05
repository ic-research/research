"""Unit test for the note-extender's generate node — asserts state shape and
status transitions, never the model's actual suggested wording (Principle VI)."""
from unittest.mock import AsyncMock, MagicMock, patch


async def test_generate_node_populates_suggestion_and_complete_status():
    from app.agents.note_extender.graph import generate_node

    fake_response = MagicMock(content="a plausible continuation")
    fake_model = MagicMock()
    fake_model.ainvoke = AsyncMock(return_value=fake_response)

    with patch("app.agents.note_extender.graph.get_chat_model", return_value=fake_model):
        state = {
            "note_id": "doc-1",
            "selected_passage": "Attention lets the model focus.",
            "surrounding_context": "Attention lets the model focus.",
            "suggestion": None,
            "status": "pending",
            "error": None,
        }
        result = await generate_node(state)

    assert result["status"] == "complete"
    assert result["error"] is None
    assert isinstance(result["suggestion"], str) and result["suggestion"] != ""
    fake_model.ainvoke.assert_awaited_once()


async def test_run_note_extender_marks_failed_on_model_error(monkeypatch):
    import uuid

    from app.agents.note_extender import graph as graph_module

    async def failing_generate(state):
        raise RuntimeError("provider unavailable")

    monkeypatch.setattr(graph_module, "generate_node", failing_generate)
    graph_module._compiled_graph = None  # force rebuild with the patched node

    result = await graph_module.run_note_extender(uuid.uuid4(), "a passage", "full note")

    assert result["status"] == "failed"
    assert result["error"]
    assert result["suggestion"] is None

    graph_module._compiled_graph = None  # don't leak the patched graph to other tests
