"""A paper's own notes (specs/014-paper-library, FR-013, T009)."""

import uuid

from sqlalchemy.exc import IntegrityError

from app.models.note import Note
from app.models.paper_note import PaperNote
from app.models.project_paper import ProjectPaper
from tests.factories import make_document, make_project


def _notes(fake_session):
    return [o for o in fake_session._objects.values() if isinstance(o, PaperNote)]


async def test_a_paper_without_notes_reads_empty_and_stores_nothing(client, fake_session):
    paper = make_document(fake_session)

    response = await client.get(f"/api/documents/{paper.id}/note")

    assert response.status_code == 200
    assert response.json() == {"content": "", "updated_at": None}
    assert _notes(fake_session) == []


async def test_notes_are_saved_as_written_and_the_last_save_wins(client, fake_session):
    paper = make_document(fake_session)
    text = "Ternary weights:\n\n  - cheaper than binary?\n"

    saved = await client.put(f"/api/documents/{paper.id}/note", json={"content": text})
    assert saved.status_code == 200
    assert saved.json()["content"] == text  # kept exactly, whitespace and all
    assert saved.json()["updated_at"] is not None

    await client.put(f"/api/documents/{paper.id}/note", json={"content": "Rewritten.\n\n"})
    read = (await client.get(f"/api/documents/{paper.id}/note")).json()
    assert read["content"] == "Rewritten.\n\n"
    assert [n.content for n in _notes(fake_session)] == ["Rewritten.\n\n"]

    # Emptied by hand is kept as empty, not removed.
    await client.put(f"/api/documents/{paper.id}/note", json={"content": ""})
    assert (await client.get(f"/api/documents/{paper.id}/note")).json()["content"] == ""


async def test_notes_belong_to_the_paper_not_a_project(client, fake_session):
    first = make_project(fake_session, title="First")
    paper = make_document(fake_session, first)
    second = make_project(fake_session, title="Second")
    fake_session.add(ProjectPaper(project_id=second.id, document_id=paper.id))
    other = make_document(fake_session, first)

    await client.put(f"/api/documents/{paper.id}/note", json={"content": "On the paper."})

    # Its projects' notes stay as they were.
    for project in (first, second):
        assert (await client.get(f"/api/projects/{project.id}/note")).json()["content"] == ""
    assert all(n.content == "" for n in fake_session._objects.values() if isinstance(n, Note))
    # Another paper has its own.
    assert (await client.get(f"/api/documents/{other.id}/note")).json()["content"] == ""
    # Taking it out of a project keeps them.
    await client.delete(f"/api/projects/{first.id}/papers/{paper.id}")
    assert (await client.get(f"/api/documents/{paper.id}/note")).json()["content"] == (
        "On the paper."
    )


async def test_an_unknown_paper_has_no_notes(client, fake_session):
    missing = uuid.uuid4()
    assert (await client.get(f"/api/documents/{missing}/note")).status_code == 404
    response = await client.put(f"/api/documents/{missing}/note", json={"content": "x"})
    assert response.status_code == 404
    assert _notes(fake_session) == []


async def test_notes_go_with_the_paper(client, fake_session):
    paper = make_document(fake_session)
    await client.put(f"/api/documents/{paper.id}/note", json={"content": "Gone soon."})

    assert (await client.delete(f"/api/documents/{paper.id}")).status_code == 204

    assert _notes(fake_session) == []


async def test_a_save_racing_another_tabs_first_save_still_wins(client, fake_session, monkeypatch):
    paper = make_document(fake_session)
    real_commit = fake_session.commit
    calls = []

    async def commit():
        calls.append(1)
        if len(calls) == 1:
            # The other tab's first save landed between our read and our write.
            fake_session.add(PaperNote(document_id=paper.id, content="From the other tab."))
            raise IntegrityError("INSERT", {}, Exception("paper_note_pkey"))
        await real_commit()

    monkeypatch.setattr(fake_session, "commit", commit)
    response = await client.put(f"/api/documents/{paper.id}/note", json={"content": "Mine."})

    assert response.status_code == 200
    assert response.json()["content"] == "Mine."
    assert [n.content for n in _notes(fake_session)] == ["Mine."]
