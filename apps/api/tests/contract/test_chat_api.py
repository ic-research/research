"""Contract tests for /api/documents/{id}/chat (FR-008-FR-011, FR-019;
contracts/api.md). Mocks the explainer graph entirely — asserts response shape,
status codes, and persisted state, never LLM wording (Principle VI)."""
import uuid


def _make_ready_document(fake_session):
    from app.models.document import Document, IngestionStatus

    document = Document(
        title="Sample Paper",
        source_filename="sample.pdf",
        file_size_bytes=1024,
        page_count=10,
        ingestion_status=IngestionStatus.READY,
    )
    fake_session.add(document)
    return document


async def test_chat_returns_complete_event_and_persists_turn(client, fake_session, monkeypatch):
    from app.api import chat as chat_module

    document = _make_ready_document(fake_session)
    cited_id = str(uuid.uuid4())

    async def fake_run_explainer(document_id, question, selected_text, **_kwargs):
        return {
            "status": "complete",
            "answer": "Self-attention lets each token weigh every other token.",
            "cited_chunk_ids": [cited_id],
        }

    monkeypatch.setattr(chat_module, "run_explainer", fake_run_explainer)

    response = await client.post(
        f"/api/documents/{document.id}/chat",
        json={"question": "What is self-attention?", "selected_text": None},
    )

    assert response.status_code == 200
    body = response.text
    assert "event: complete" in body
    assert cited_id in body

    turns = [obj for obj in fake_session._objects.values() if hasattr(obj, "question")]
    assert len(turns) == 1
    assert turns[0].status.value == "complete"
    assert turns[0].answer is not None


async def test_chat_returns_error_event_and_marks_turn_failed(client, fake_session, monkeypatch):
    from app.api import chat as chat_module

    document = _make_ready_document(fake_session)

    async def fake_run_explainer(document_id, question, selected_text, **_kwargs):
        return {"status": "failed", "error": "The model provider timed out.", "cited_chunk_ids": []}

    monkeypatch.setattr(chat_module, "run_explainer", fake_run_explainer)

    response = await client.post(
        f"/api/documents/{document.id}/chat",
        json={"question": "What is self-attention?"},
    )

    assert response.status_code == 200
    assert "event: error" in response.text

    turns = [obj for obj in fake_session._objects.values() if hasattr(obj, "question")]
    assert turns[0].status.value == "failed"
    assert turns[0].error_message == "The model provider timed out."


async def test_chat_rejects_when_document_not_ready(client, fake_session):
    from app.models.document import Document, IngestionStatus

    document = Document(
        title="Still Processing",
        source_filename="wip.pdf",
        file_size_bytes=1024,
        page_count=5,
        ingestion_status=IngestionStatus.PROCESSING,
    )
    fake_session.add(document)

    response = await client.post(
        f"/api/documents/{document.id}/chat", json={"question": "anything"}
    )

    assert response.status_code == 409


async def test_get_chat_history_returns_persisted_turns(client, fake_session):
    from app.models.chat_turn import ChatTurn, ChatTurnStatus

    document = _make_ready_document(fake_session)
    chat_turn = ChatTurn(
        document_id=document.id,
        question="What is attention?",
        answer="An answer.",
        status=ChatTurnStatus.COMPLETE,
        cited_chunk_ids=[],
        images=[],
    )
    fake_session.add(chat_turn)
    await fake_session.refresh(chat_turn)  # sets created_at, as the real session would on commit

    response = await client.get(f"/api/documents/{document.id}/chat")

    assert response.status_code == 200
    body = response.json()
    assert len(body) == 1
    assert body[0]["question"] == "What is attention?"
    assert body[0]["status"] == "complete"
    assert body[0]["image_urls"] == []


_PNG_1X1 = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00\x01"
    b"\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
)


async def test_chat_rejects_empty_text_without_image(client, fake_session):
    document = _make_ready_document(fake_session)

    response = await client.post(
        f"/api/documents/{document.id}/chat", json={"question": "   "}
    )

    assert response.status_code == 422
    assert response.json()["error"] == "empty_message"


async def test_chat_persists_image_and_exposes_it_on_history(
    client, fake_session, monkeypatch, tmp_path
):
    import base64
    from pathlib import Path

    from app.agents.explainer.graph import IMAGE_ONLY_QUESTION
    from app.api import chat as chat_module

    monkeypatch.setattr(chat_module, "CHAT_IMAGES_DIR", tmp_path)
    document = _make_ready_document(fake_session)
    seen = {}

    async def fake_run_explainer(document_id, question, selected_text, **kwargs):
        seen["question"] = question
        seen["images"] = kwargs.get("images")
        return {
            "status": "complete",
            "answer": "The equation is a residual connection.",
            "cited_chunk_ids": [],
        }

    monkeypatch.setattr(chat_module, "run_explainer", fake_run_explainer)

    encoded = base64.b64encode(_PNG_1X1).decode("ascii")
    response = await client.post(
        f"/api/documents/{document.id}/chat",
        json={
            "question": "",
            "images": [
                {"image_base64": encoded, "image_media_type": "image/png"},
                {"image_base64": encoded, "image_media_type": "image/png"},
            ],
        },
    )

    assert response.status_code == 200
    assert "event: complete" in response.text
    assert seen["question"] == IMAGE_ONLY_QUESTION
    assert seen["images"] == [(_PNG_1X1, "image/png"), (_PNG_1X1, "image/png")]

    turns = [obj for obj in fake_session._objects.values() if hasattr(obj, "question")]
    assert len(turns[0].images) == 2
    assert Path(turns[0].images[0]["path"]).read_bytes() == _PNG_1X1
    assert Path(turns[0].images[1]["path"]).read_bytes() == _PNG_1X1
    assert turns[0].question == ""

    history = await client.get(f"/api/documents/{document.id}/chat")
    assert history.status_code == 200
    row = history.json()[0]
    assert row["image_urls"] == [
        f"/api/documents/{document.id}/chat/{turns[0].id}/image/0",
        f"/api/documents/{document.id}/chat/{turns[0].id}/image/1",
    ]
    assert row["question"] == ""

    first = await client.get(row["image_urls"][0])
    second = await client.get(row["image_urls"][1])
    assert first.status_code == 200
    assert first.content == _PNG_1X1
    assert second.content == _PNG_1X1
