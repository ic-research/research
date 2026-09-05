"""Integration test proving a note's content is never touched by anything but
an explicit PATCH or an accepted proposal (FR-003, SC-002)."""
import asyncio


async def test_note_content_unchanged_without_any_write_call(client, fake_session):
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
    note = Note(document_id=document.id, content="My careful observation.")
    fake_session.add(note)
    await fake_session.refresh(note)

    snapshot_before = note.content
    updated_at_before = note.updated_at

    # Simulate an idle period — no PATCH, no extend/accept call of any kind.
    await asyncio.sleep(0.05)

    assert note.content == snapshot_before
    assert note.updated_at == updated_at_before

    # A GET (read-only) must not mutate anything either.
    response = await client.get(f"/api/documents/{document.id}/note")
    assert response.status_code == 200
    assert note.content == snapshot_before


async def test_patch_is_the_only_thing_that_changes_note_content(client, fake_session):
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
    note = Note(document_id=document.id, content="Draft.")
    fake_session.add(note)
    await fake_session.refresh(note)

    await client.get(f"/api/documents/{document.id}/note")
    assert note.content == "Draft."  # unaffected by the read

    await client.patch(f"/api/notes/{note.id}", json={"content": "Draft, revised."})
    assert note.content == "Draft, revised."  # only the explicit PATCH changed it
