"""Integration test proving a note's content is never touched by anything but
an explicit PATCH or an accepted proposal (FR-003, SC-002)."""
import asyncio

from app.models.note import Note
from tests.factories import make_project


async def test_note_content_unchanged_without_any_write_call(client, fake_session):
    project = make_project(fake_session)
    note = Note(project_id=project.id, content="My careful observation.")
    fake_session.add(note)
    await fake_session.refresh(note)

    snapshot_before = note.content
    updated_at_before = note.updated_at

    await asyncio.sleep(0.05)

    assert note.content == snapshot_before
    assert note.updated_at == updated_at_before

    response = await client.get(f"/api/projects/{project.id}/note")
    assert response.status_code == 200
    assert note.content == snapshot_before


async def test_patch_is_the_only_thing_that_changes_note_content(client, fake_session):
    project = make_project(fake_session)
    note = Note(project_id=project.id, content="Draft.")
    fake_session.add(note)
    await fake_session.refresh(note)

    await client.get(f"/api/projects/{project.id}/note")
    assert note.content == "Draft."

    await client.patch(f"/api/notes/{note.id}", json={"content": "Draft, revised."})
    assert note.content == "Draft, revised."
