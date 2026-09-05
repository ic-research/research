"""Integration test for the full propose -> accept/discard/fail lifecycle,
focused on the byte-identical guarantee (FR-009, FR-011, SC-004): whatever
path a proposal takes other than acceptance must leave note.content exactly
as it was (constitution Principle VI — state, never wording)."""


def _make_document_and_note(fake_session, content: str):
    from app.models.document import Document, IngestionStatus
    from app.models.note import Note

    document = Document(
        title="Sample Paper",
        source_filename="sample.pdf",
        file_size_bytes=1024,
        page_count=10,
        ingestion_status=IngestionStatus.READY,
    )
    fake_session.add(document)
    note = Note(document_id=document.id, content=content)
    fake_session.add(note)
    return document, note


async def test_discard_and_failure_both_leave_content_byte_identical(client, fake_session, monkeypatch):
    from app.api import notes as notes_module

    original = "Attention lets the model focus on relevant tokens."
    _document, note = _make_document_and_note(fake_session, original)

    async def succeeding_extender(note_id, selected_passage, surrounding_context):
        return {"status": "complete", "suggestion": " Extra sentence.", "error": None}

    monkeypatch.setattr(notes_module, "run_note_extender", succeeding_extender)

    extend_response = await client.post(
        f"/api/notes/{note.id}/extend",
        json={"selected_passage": original, "selection_start": 0, "selection_end": len(original)},
    )
    assert extend_response.status_code == 201
    assert note.content == original  # extend alone never mutates content

    discard_response = await client.post(f"/api/notes/{note.id}/proposal/discard")
    assert discard_response.status_code == 204
    assert note.content == original  # byte-identical after discard (SC-004)

    async def failing_extender(note_id, selected_passage, surrounding_context):
        return {"status": "failed", "suggestion": None, "error": "timeout"}

    monkeypatch.setattr(notes_module, "run_note_extender", failing_extender)

    failed_response = await client.post(
        f"/api/notes/{note.id}/extend",
        json={"selected_passage": original, "selection_start": 0, "selection_end": len(original)},
    )
    assert failed_response.status_code == 502
    assert note.content == original  # byte-identical after a failed request too


async def test_accept_merges_exactly_the_suggestion_at_recorded_offsets(client, fake_session, monkeypatch):
    from app.api import notes as notes_module

    original = "Attention lets the model focus."
    _document, note = _make_document_and_note(fake_session, original)

    async def succeeding_extender(note_id, selected_passage, surrounding_context):
        return {"status": "complete", "suggestion": " on the most relevant tokens.", "error": None}

    monkeypatch.setattr(notes_module, "run_note_extender", succeeding_extender)

    await client.post(
        f"/api/notes/{note.id}/extend",
        json={"selected_passage": original, "selection_start": 0, "selection_end": len(original)},
    )

    accept_response = await client.post(f"/api/notes/{note.id}/proposal/accept")

    assert accept_response.status_code == 200
    assert note.content == original + " on the most relevant tokens."


async def test_accept_fails_gracefully_when_note_edited_since_proposal(client, fake_session, monkeypatch):
    from app.api import notes as notes_module

    original = "Attention lets the model focus."
    _document, note = _make_document_and_note(fake_session, original)

    async def succeeding_extender(note_id, selected_passage, surrounding_context):
        return {"status": "complete", "suggestion": " on tokens.", "error": None}

    monkeypatch.setattr(notes_module, "run_note_extender", succeeding_extender)

    await client.post(
        f"/api/notes/{note.id}/extend",
        json={"selected_passage": original, "selection_start": 0, "selection_end": len(original)},
    )

    # The researcher keeps typing before accepting — offsets no longer match.
    note.content = "Something completely different now."

    accept_response = await client.post(f"/api/notes/{note.id}/proposal/accept")

    assert accept_response.status_code == 409
    assert note.content == "Something completely different now."  # not corrupted
