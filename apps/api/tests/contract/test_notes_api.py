"""Contract tests for /api/projects/{id}/note and /api/notes/{note_id}."""
import uuid

from app.models.note import Note
from app.models.source_excerpt import SourceExcerpt
from tests.factories import make_document, make_project


async def test_get_note_lazily_creates_an_empty_note(client, fake_session):
    project = make_project(fake_session)

    response = await client.get(f"/api/projects/{project.id}/note")

    assert response.status_code == 200
    body = response.json()
    assert body["content"] == ""
    assert body["pending_proposal"] is None


async def test_get_note_returns_404_for_unknown_project(client):
    response = await client.get(f"/api/projects/{uuid.uuid4()}/note")
    assert response.status_code == 404


async def test_patch_note_saves_content(client, fake_session):
    project = make_project(fake_session)
    note = Note(project_id=project.id, content="")
    fake_session.add(note)

    response = await client.patch(f"/api/notes/{note.id}", json={"content": "My first observation."})

    assert response.status_code == 200
    assert note.content == "My first observation."
    assert not any(isinstance(o, SourceExcerpt) for o in fake_session._objects.values())


async def test_extend_rejects_empty_selection(client, fake_session):
    project = make_project(fake_session)
    note = Note(project_id=project.id, content="Some text.")
    fake_session.add(note)

    response = await client.post(
        f"/api/notes/{note.id}/extend",
        json={"selected_passage": "", "selection_start": 0, "selection_end": 0},
    )

    assert response.status_code == 422
    assert response.json()["error"] == "empty_selection"


async def test_extend_creates_a_proposal_without_touching_note_content(client, fake_session, monkeypatch):
    from app.api import notes as notes_module

    project = make_project(fake_session)
    note = Note(project_id=project.id, content="Attention lets the model focus.")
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
    assert note.content == original_content


async def test_extend_failure_returns_502_and_leaves_note_untouched(client, fake_session, monkeypatch):
    from app.api import notes as notes_module

    project = make_project(fake_session)
    note = Note(project_id=project.id, content="Original content.")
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
    from app.models.note_proposal import NoteProposal

    project = make_project(fake_session)
    note = Note(project_id=project.id, content="Attention lets the model focus.")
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
    assert not any(isinstance(o, NoteProposal) for o in fake_session._objects.values())


async def test_accept_returns_404_when_no_pending_proposal(client, fake_session):
    project = make_project(fake_session)
    note = Note(project_id=project.id, content="Some content.")
    fake_session.add(note)

    response = await client.post(f"/api/notes/{note.id}/proposal/accept")
    assert response.status_code == 404


async def test_quote_into_notes_appends_content_and_records_an_excerpt(client, fake_session):
    project = make_project(fake_session)
    document = make_document(fake_session, project=project)

    response = await client.post(
        f"/api/projects/{project.id}/notes/quote",
        json={
            "quoted_text": "Attention lets the model\nfocus on relevant tokens.",
            "document_id": str(document.id),
            "page": 4,
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert "Attention lets the model focus on relevant tokens." in body["content"]

    excerpts = [o for o in fake_session._objects.values() if isinstance(o, SourceExcerpt)]
    assert len(excerpts) == 1
    assert excerpts[0].project_id == project.id
    assert excerpts[0].document_id == document.id
    assert excerpts[0].page == 4
    assert excerpts[0].quoted_text == "Attention lets the model focus on relevant tokens."


async def test_quote_into_notes_dehyphenates_line_wrapped_words(client, fake_session):
    project = make_project(fake_session)
    document = make_document(fake_session, project=project)

    response = await client.post(
        f"/api/projects/{project.id}/notes/quote",
        json={"quoted_text": "sparse rout-\ning scheme", "document_id": str(document.id), "page": 1},
    )

    assert response.status_code == 200
    assert "sparse routing scheme" in response.json()["content"]


async def test_quote_into_notes_appends_after_existing_content(client, fake_session):
    project = make_project(fake_session)
    document = make_document(fake_session, project=project)
    note = Note(project_id=project.id, content="Earlier note.")
    fake_session.add(note)

    response = await client.post(
        f"/api/projects/{project.id}/notes/quote",
        json={"quoted_text": "A new passage.", "document_id": str(document.id), "page": 2},
    )

    assert response.status_code == 200
    assert response.json()["content"] == "Earlier note.\n\nA new passage.\n"


async def test_quote_into_notes_rejects_a_document_from_another_project(client, fake_session):
    project = make_project(fake_session)
    other_project = make_project(fake_session, title="Someone else's project")
    document = make_document(fake_session, project=other_project)

    response = await client.post(
        f"/api/projects/{project.id}/notes/quote",
        json={"quoted_text": "Borrowed text.", "document_id": str(document.id), "page": 1},
    )

    assert response.status_code == 404


async def test_quote_into_notes_rejects_blank_text(client, fake_session):
    project = make_project(fake_session)
    document = make_document(fake_session, project=project)

    response = await client.post(
        f"/api/projects/{project.id}/notes/quote",
        json={"quoted_text": "   \n\n  ", "document_id": str(document.id), "page": 1},
    )

    assert response.status_code == 422


async def test_discard_leaves_note_untouched(client, fake_session):
    from app.models.note_proposal import NoteProposal

    project = make_project(fake_session)
    note = Note(project_id=project.id, content="Untouched content.")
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
