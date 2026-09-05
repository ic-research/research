"""Contract tests for /api/documents/{id}/note and /api/notes/{note_id}
(FR-001-FR-010; contracts/api.md). Asserts response shape, status codes, and
which fields get written — never LLM wording (constitution Principle VI)."""
import uuid


def _make_document(fake_session):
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


async def test_get_note_lazily_creates_an_empty_note(client, fake_session):
    document = _make_document(fake_session)

    response = await client.get(f"/api/documents/{document.id}/note")

    assert response.status_code == 200
    body = response.json()
    assert body["content"] == ""
    assert body["pending_proposal"] is None


async def test_get_note_returns_404_for_unknown_document(client):
    response = await client.get(f"/api/documents/{uuid.uuid4()}/note")
    assert response.status_code == 404


async def test_patch_note_saves_content(client, fake_session):
    from app.models.note import Note

    document = _make_document(fake_session)
    note = Note(document_id=document.id, content="")
    fake_session.add(note)

    response = await client.patch(f"/api/notes/{note.id}", json={"content": "My first observation."})

    assert response.status_code == 200
    assert note.content == "My first observation."


async def test_extend_rejects_empty_selection(client, fake_session):
    from app.models.note import Note

    document = _make_document(fake_session)
    note = Note(document_id=document.id, content="Some text.")
    fake_session.add(note)

    response = await client.post(
        f"/api/notes/{note.id}/extend",
        json={"selected_passage": "", "selection_start": 0, "selection_end": 0},
    )

    assert response.status_code == 422
    assert response.json()["error"] == "empty_selection"


async def test_extend_creates_a_proposal_without_touching_note_content(client, fake_session, monkeypatch):
    from app.api import notes as notes_module
    from app.models.note import Note

    document = _make_document(fake_session)
    note = Note(document_id=document.id, content="Attention lets the model focus.")
    fake_session.add(note)

    async def fake_run_note_extender(note_id, selected_passage, surrounding_context):
        return {"status": "complete", "suggestion": " on the most relevant tokens.", "error": None}

    monkeypatch.setattr(notes_module, "run_note_extender", fake_run_note_extender)

    original_content = note.content
    response = await client.post(
        f"/api/notes/{note.id}/extend",
        json={
            "selected_passage": "Attention lets the model focus.",
            "selection_start": 0,
            "selection_end": len("Attention lets the model focus."),
        },
    )

    assert response.status_code == 201
    body = response.json()
    assert body["suggestion"] == " on the most relevant tokens."
    assert note.content == original_content  # extend must never touch note.content (FR-003, FR-008)


async def test_extend_failure_returns_502_and_leaves_note_untouched(client, fake_session, monkeypatch):
    from app.api import notes as notes_module
    from app.models.note import Note

    document = _make_document(fake_session)
    note = Note(document_id=document.id, content="Original content.")
    fake_session.add(note)

    async def failing_run_note_extender(note_id, selected_passage, surrounding_context):
        return {"status": "failed", "suggestion": None, "error": "The model provider timed out."}

    monkeypatch.setattr(notes_module, "run_note_extender", failing_run_note_extender)

    response = await client.post(
        f"/api/notes/{note.id}/extend",
        json={"selected_passage": "Original", "selection_start": 0, "selection_end": 8},
    )

    assert response.status_code == 502
    assert note.content == "Original content."


async def test_accept_merges_suggestion_and_clears_proposal(client, fake_session):
    from app.models.note import Note
    from app.models.note_proposal import NoteProposal

    document = _make_document(fake_session)
    note = Note(document_id=document.id, content="Attention lets the model focus.")
    fake_session.add(note)
    proposal = NoteProposal(
        note_id=note.id,
        selected_passage="Attention lets the model focus.",
        selection_start=0,
        selection_end=len("Attention lets the model focus."),
        suggestion=" on the most relevant tokens.",
    )
    fake_session.add(proposal)

    response = await client.post(f"/api/notes/{note.id}/proposal/accept")

    assert response.status_code == 200
    assert note.content == "Attention lets the model focus. on the most relevant tokens."
    assert any(o is note for o in fake_session._objects.values())  # note itself still exists
    assert not any(isinstance(o, NoteProposal) for o in fake_session._objects.values())


async def test_accept_returns_404_when_no_pending_proposal(client, fake_session):
    from app.models.note import Note

    document = _make_document(fake_session)
    note = Note(document_id=document.id, content="Some content.")
    fake_session.add(note)

    response = await client.post(f"/api/notes/{note.id}/proposal/accept")

    assert response.status_code == 404


async def test_discard_leaves_note_untouched(client, fake_session):
    from app.models.note import Note
    from app.models.note_proposal import NoteProposal

    document = _make_document(fake_session)
    note = Note(document_id=document.id, content="Untouched content.")
    fake_session.add(note)
    proposal = NoteProposal(
        note_id=note.id,
        selected_passage="Untouched",
        selection_start=0,
        selection_end=9,
        suggestion=" and more.",
    )
    fake_session.add(proposal)

    response = await client.post(f"/api/notes/{note.id}/proposal/discard")

    assert response.status_code == 204
    assert note.content == "Untouched content."
    assert not any(isinstance(o, NoteProposal) for o in fake_session._objects.values())
