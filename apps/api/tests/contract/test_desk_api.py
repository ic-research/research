"""Contract tests for GET /api/desk — project counts and flags."""
from app.models.article import Article
from app.models.document import IngestionStatus
from app.models.note import Note
from tests.factories import make_document, make_project


async def test_empty_desk(client):
    response = await client.get("/api/desk")
    assert response.status_code == 200
    body = response.json()
    assert body == {
        "projects": 0,
        "papers": 0,
        "ready": 0,
        "notes_started": 0,
        "articles_drafted": 0,
        "items": [],
    }


async def test_desk_counts_projects_notes_and_articles(client, fake_session):
    ready_project = make_project(fake_session, title="Ready project")
    failed_project = make_project(fake_session, title="Failed project")
    empty_project = make_project(fake_session, title="Empty project")

    make_document(fake_session, ready_project, title="Ready paper")
    make_document(fake_session, failed_project, title="Failed paper", ingestion_status=IngestionStatus.FAILED)
    make_document(
        fake_session, failed_project, title="Processing paper", ingestion_status=IngestionStatus.PROCESSING
    )

    fake_session.add(Note(project_id=ready_project.id, content="Attention is all you need."))
    fake_session.add(Note(project_id=failed_project.id, content="   "))
    fake_session.add(Article(project_id=ready_project.id, title="Draft", content="Notes became a draft."))

    response = await client.get("/api/desk")
    assert response.status_code == 200
    body = response.json()
    assert body["projects"] == 3
    assert body["papers"] == 3
    assert body["ready"] == 1
    assert body["notes_started"] == 1
    assert body["articles_drafted"] == 1

    by_title = {row["title"]: row for row in body["items"]}
    assert by_title["Ready project"]["has_notes"] is True
    assert by_title["Ready project"]["has_article"] is True
    assert by_title["Ready project"]["paper_count"] == 1
    assert by_title["Failed project"]["has_notes"] is False
    assert by_title["Empty project"]["paper_count"] == 0
    assert by_title["Empty project"]["has_article"] is False
