"""Contract tests for project CRUD (FR-001–FR-003, FR-015)."""
import uuid

from app.models.article import Article
from app.models.note import Note
from tests.factories import make_document, make_project


async def test_create_project_defaults_title(client):
    response = await client.post("/api/projects", json={})
    assert response.status_code == 201
    body = response.json()
    assert body["title"] == "Untitled project"
    assert "id" in body


async def test_rename_and_get_project(client, fake_session):
    project = make_project(fake_session, title="Draft name")
    make_document(fake_session, project, title="Paper A")

    renamed = await client.patch(f"/api/projects/{project.id}", json={"title": "Attention study"})
    assert renamed.status_code == 200
    assert renamed.json()["title"] == "Attention study"

    loaded = await client.get(f"/api/projects/{project.id}")
    assert loaded.status_code == 200
    body = loaded.json()
    assert body["title"] == "Attention study"
    assert len(body["documents"]) == 1
    assert body["documents"][0]["title"] == "Paper A"


async def test_delete_project_removes_notes_and_articles_but_keeps_its_papers(
    client, fake_session, vector_deletions
):
    from app.models.project import Project
    from app.models.project_paper import ProjectPaper

    project = make_project(fake_session, title="To remove")
    document = make_document(fake_session, project)
    fake_session.add(Note(project_id=project.id, content="Keep? No."))
    fake_session.add(Article(project_id=project.id, title="Draft", content="Body"))

    response = await client.delete(f"/api/projects/{project.id}")
    assert response.status_code == 204
    assert await fake_session.get(Project, project.id) is None
    assert not any(isinstance(obj, Note) for obj in fake_session._objects.values())
    assert not any(isinstance(obj, Article) for obj in fake_session._objects.values())
    # The paper stays in the library, with its vectors; only the membership goes
    # (specs/014-paper-library, FR-005).
    assert await fake_session.get(type(document), document.id) is document
    assert not any(isinstance(obj, ProjectPaper) for obj in fake_session._objects.values())
    assert vector_deletions == []


async def test_unknown_project_returns_404(client):
    response = await client.get(f"/api/projects/{uuid.uuid4()}")
    assert response.status_code == 404
