"""Contract tests for GET /api/desk — counts and per-document flags, not LLM output."""
from datetime import datetime, timezone

from app.models.article import Article
from app.models.document import Document, IngestionStatus
from app.models.note import Note


def _document(**kwargs) -> Document:
    now = datetime.now(timezone.utc)
    defaults = dict(
        title="Paper",
        source_filename="paper.pdf",
        file_size_bytes=1024,
        page_count=10,
        ingestion_status=IngestionStatus.READY,
        created_at=now,
    )
    defaults.update(kwargs)
    return Document(**defaults)


async def test_empty_desk(client):
    response = await client.get("/api/desk")
    assert response.status_code == 200
    body = response.json()
    assert body == {
        "papers": 0,
        "ready": 0,
        "notes_started": 0,
        "articles_drafted": 0,
        "documents": [],
    }


async def test_desk_counts_notes_articles_and_skips_empty_notes(client, fake_session):
    ready = _document(title="Ready paper")
    failed = _document(title="Failed paper", ingestion_status=IngestionStatus.FAILED)
    processing = _document(title="Processing paper", ingestion_status=IngestionStatus.PROCESSING)
    fake_session.add(ready)
    fake_session.add(failed)
    fake_session.add(processing)

    fake_session.add(Note(document_id=ready.id, content="Attention is all you need."))
    fake_session.add(Note(document_id=failed.id, content="   "))
    fake_session.add(
        Article(
            document_id=ready.id,
            title="Draft",
            sections=[{"heading": "Overview", "content": "Notes became a draft."}],
        )
    )

    response = await client.get("/api/desk")
    assert response.status_code == 200
    body = response.json()
    assert body["papers"] == 3
    assert body["ready"] == 1
    assert body["notes_started"] == 1
    assert body["articles_drafted"] == 1

    by_title = {row["title"]: row for row in body["documents"]}
    assert by_title["Ready paper"]["has_notes"] is True
    assert by_title["Ready paper"]["has_article"] is True
    assert by_title["Failed paper"]["has_notes"] is False
    assert by_title["Processing paper"]["has_notes"] is False
    assert by_title["Processing paper"]["has_article"] is False
