"""Contract tests for /api/documents/{id}/article and /api/articles/{id}/...
(FR-001-FR-014; contracts/api.md). Asserts response shape, status codes, and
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


def _make_note(fake_session, document_id, content="Attention lets the model focus on relevant tokens."):
    from app.models.note import Note

    note = Note(document_id=document_id, content=content)
    fake_session.add(note)
    return note


async def test_generate_rejects_document_with_no_notes(client, fake_session):
    document = _make_document(fake_session)
    _make_note(fake_session, document.id, content="")

    response = await client.post(f"/api/documents/{document.id}/article")

    assert response.status_code == 409
    assert response.json()["error"] == "no_notes"


async def test_generate_creates_a_persisted_article(client, fake_session, monkeypatch):
    from app.api import articles as articles_module

    document = _make_document(fake_session)
    _make_note(fake_session, document.id)

    async def fake_run_article_writer(notes_content):
        return {
            "status": "complete",
            "title": "Understanding Attention",
            "sections": [{"heading": "Overview", "content": "Attention focuses on relevant tokens."}],
            "error": None,
        }

    monkeypatch.setattr(articles_module, "run_article_writer", fake_run_article_writer)

    response = await client.post(f"/api/documents/{document.id}/article")

    assert response.status_code == 201
    body = response.json()
    assert body["title"] == "Understanding Attention"
    assert len(body["sections"]) == 1

    get_response = await client.get(f"/api/documents/{document.id}/article")
    assert get_response.status_code == 200
    assert get_response.json()["title"] == "Understanding Attention"


async def test_generate_failure_leaves_no_article_created(client, fake_session, monkeypatch):
    from app.api import articles as articles_module
    from app.models.article import Article

    document = _make_document(fake_session)
    _make_note(fake_session, document.id)

    async def failing_run_article_writer(notes_content):
        return {"status": "failed", "title": None, "sections": None, "error": "timeout"}

    monkeypatch.setattr(articles_module, "run_article_writer", failing_run_article_writer)

    response = await client.post(f"/api/documents/{document.id}/article")

    assert response.status_code == 502
    assert not any(isinstance(o, Article) for o in fake_session._objects.values())


async def test_get_article_returns_404_when_none_exists(client, fake_session):
    document = _make_document(fake_session)

    response = await client.get(f"/api/documents/{document.id}/article")

    assert response.status_code == 404


async def test_regenerate_replaces_the_same_article_row(client, fake_session, monkeypatch):
    from app.api import articles as articles_module
    from app.models.article import Article

    document = _make_document(fake_session)
    _make_note(fake_session, document.id)

    call_count = {"n": 0}

    async def fake_run_article_writer(notes_content):
        call_count["n"] += 1
        return {
            "status": "complete",
            "title": f"Draft {call_count['n']}",
            "sections": [{"heading": "H", "content": "C"}],
            "error": None,
        }

    monkeypatch.setattr(articles_module, "run_article_writer", fake_run_article_writer)

    first = await client.post(f"/api/documents/{document.id}/article")
    second = await client.post(f"/api/documents/{document.id}/article")

    assert first.json()["id"] == second.json()["id"]
    assert second.json()["title"] == "Draft 2"
    articles = [o for o in fake_session._objects.values() if isinstance(o, Article)]
    assert len(articles) == 1


async def test_evaluate_returns_report_and_updates_get_response(client, fake_session, monkeypatch):
    from app.api import articles as articles_module
    from app.models.article import Article

    document = _make_document(fake_session)
    article = Article(
        document_id=document.id,
        title="Draft",
        sections=[{"heading": "H", "content": "C"}],
    )
    fake_session.add(article)
    await fake_session.refresh(article)

    async def fake_run_article_evaluator(notes_content, article_title, article_sections):
        return {
            "status": "complete",
            "coverage_gaps": [],
            "unsupported_claims": [],
            "overall_assessment": "No issues found.",
            "error": None,
        }

    monkeypatch.setattr(articles_module, "run_article_evaluator", fake_run_article_evaluator)

    response = await client.post(f"/api/articles/{article.id}/evaluate")

    assert response.status_code == 200
    body = response.json()
    assert body["overall_assessment"] == "No issues found."
    assert body["stale"] is False

    get_response = await client.get(f"/api/documents/{document.id}/article")
    assert get_response.json()["evaluation"]["overall_assessment"] == "No issues found."


async def test_revise_section_changes_only_the_target_section(client, fake_session, monkeypatch):
    from app.api import articles as articles_module
    from app.models.article import Article

    document = _make_document(fake_session)
    article = Article(
        document_id=document.id,
        title="Draft",
        sections=[
            {"heading": "Intro", "content": "Original intro."},
            {"heading": "Body", "content": "Original body."},
        ],
    )
    fake_session.add(article)

    async def fake_run_revise_section(notes_content, article_title, article_sections, section_index, instruction):
        return {"status": "complete", "section": {"heading": "Intro", "content": "Revised intro."}, "error": None}

    monkeypatch.setattr(articles_module, "run_revise_section", fake_run_revise_section)

    response = await client.post(
        f"/api/articles/{article.id}/sections/0/revise", json={"instruction": "make it punchier"}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["sections"][0]["content"] == "Revised intro."
    assert body["sections"][1]["content"] == "Original body."  # untouched


async def test_revise_section_rejects_out_of_range_index(client, fake_session):
    from app.models.article import Article

    document = _make_document(fake_session)
    article = Article(document_id=document.id, title="Draft", sections=[{"heading": "H", "content": "C"}])
    fake_session.add(article)

    response = await client.post(f"/api/articles/{article.id}/sections/99/revise", json={"instruction": None})

    assert response.status_code == 404
    assert response.json()["error"] == "section_not_found"


async def test_evaluate_returns_404_for_unknown_article(client):
    response = await client.post(f"/api/articles/{uuid.uuid4()}/evaluate")
    assert response.status_code == 404
