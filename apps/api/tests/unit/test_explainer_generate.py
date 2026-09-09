"""Unit tests for the explainer generate node. Asserts message shape (text vs
multimodal), never the model's wording (Principle VI)."""
from unittest.mock import AsyncMock, MagicMock, patch


def _base_state(**overrides):
    state = {
        "document_id": "doc-1",
        "question": "What is this?",
        "selected_text": None,
        "images": [],
        "retrieved_chunks": [
            {"id": "chunk-1", "text": "A relevant passage.", "source_locator": "p.1"}
        ],
        "answer": None,
        "cited_indices": [],
        "cited_chunk_ids": [],
        "status": "pending",
        "error": None,
    }
    state.update(overrides)
    return state


def _fake_structured_model():
    response = MagicMock()
    response.answer = "An explanation."
    response.cited_indices = [1]
    structured = MagicMock()
    structured.ainvoke = AsyncMock(return_value=response)
    model = MagicMock()
    model.with_structured_output.return_value = structured
    return model, structured


async def test_generate_node_sends_plain_text_when_no_image():
    from app.agents.explainer.graph import generate_node

    model, structured = _fake_structured_model()
    with patch("app.agents.explainer.graph.get_chat_model", return_value=model):
        result = await generate_node(_base_state())

    assert result["answer"] == "An explanation."
    payload = structured.ainvoke.await_args.args[0]
    assert isinstance(payload, str)


async def test_generate_node_sends_image_content_part_when_image_present():
    from app.agents.explainer.graph import generate_node

    model, structured = _fake_structured_model()
    with patch("app.agents.explainer.graph.get_chat_model", return_value=model):
        result = await generate_node(
            _base_state(
                images=[
                    {"base64": "abc123", "media_type": "image/png"},
                    {"base64": "def456", "media_type": "image/jpeg"},
                ]
            )
        )

    assert result["answer"] == "An explanation."
    payload = structured.ainvoke.await_args.args[0]
    content = payload[0].content
    types = [part["type"] for part in content]
    assert types == ["text", "image_url", "image_url"]
    assert content[1]["image_url"]["url"].startswith("data:image/png;base64,")
    assert content[2]["image_url"]["url"].startswith("data:image/jpeg;base64,")
