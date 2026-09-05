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

    async def fake_run_explainer(document_id, question, selected_text):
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

    async def fake_run_explainer(document_id, question, selected_text):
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
    )
    fake_session.add(chat_turn)
    await fake_session.refresh(chat_turn)  # sets created_at, as the real session would on commit

    response = await client.get(f"/api/documents/{document.id}/chat")

    assert response.status_code == 200
    body = response.json()
    assert len(body) == 1
    assert body[0]["question"] == "What is attention?"
    assert body[0]["status"] == "complete"
