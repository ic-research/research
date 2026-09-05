"""Integration test proving an evaluation report persists through a
regenerate/revise (never deleted) but is flagged stale once the article's
updated_at moves past what was evaluated (FR-011, research.md §2)."""
import asyncio


def _make_document_with_note(fake_session, notes_content="Attention lets the model focus."):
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
    fake_session.add(Note(document_id=document.id, content=notes_content))
    return document


async def test_regenerating_the_article_marks_its_evaluation_stale(client, fake_session, monkeypatch):
    from app.api import articles as articles_module

    document = _make_document_with_note(fake_session)

    async def fake_writer(notes_content):
        return {"status": "complete", "title": "Draft 1", "sections": [{"heading": "H", "content": "C"}], "error": None}

    monkeypatch.setattr(articles_module, "run_article_writer", fake_writer)
    generate_response = await client.post(f"/api/documents/{document.id}/article")
    article_id = generate_response.json()["id"]

    async def fake_evaluator(notes_content, article_title, article_sections):
        return {
            "status": "complete",
            "coverage_gaps": [],
            "unsupported_claims": [],
            "overall_assessment": "No issues found.",
            "error": None,
        }

    monkeypatch.setattr(articles_module, "run_article_evaluator", fake_evaluator)
    evaluate_response = await client.post(f"/api/articles/{article_id}/evaluate")
    assert evaluate_response.json()["stale"] is False

    # updated_at has second-level precision in real Postgres timestamps; make
    # sure the regeneration's timestamp is observably later than the first.
    await asyncio.sleep(0.01)

    async def fake_writer_v2(notes_content):
        return {"status": "complete", "title": "Draft 2", "sections": [{"heading": "H2", "content": "C2"}], "error": None}

    monkeypatch.setattr(articles_module, "run_article_writer", fake_writer_v2)
    await client.post(f"/api/documents/{document.id}/article")

    get_response = await client.get(f"/api/documents/{document.id}/article")
    body = get_response.json()

    assert body["title"] == "Draft 2"
    assert body["evaluation"] is not None  # not deleted by regeneration
    assert body["evaluation"]["overall_assessment"] == "No issues found."  # still the old report
    assert body["evaluation"]["stale"] is True  # but now flagged as outdated


async def test_revising_a_section_also_marks_the_evaluation_stale(client, fake_session, monkeypatch):
    from app.api import articles as articles_module
    from app.models.article import Article
    from app.models.evaluation_report import EvaluationReport

    document = _make_document_with_note(fake_session)
    article = Article(
        document_id=document.id,
        title="Draft",
        sections=[{"heading": "Intro", "content": "Original."}],
    )
    fake_session.add(article)
    await fake_session.refresh(article)
    fake_session.add(
        EvaluationReport(
            article_id=article.id,
            coverage_gaps=[],
            unsupported_claims=[],
            overall_assessment="No issues found.",
            evaluated_article_version=article.updated_at,
        )
    )

    async def fake_revise(notes_content, article_title, article_sections, section_index, instruction):
        return {"status": "complete", "section": {"heading": "Intro", "content": "Revised."}, "error": None}

    monkeypatch.setattr(articles_module, "run_revise_section", fake_revise)

    await asyncio.sleep(0.01)
    await client.post(f"/api/articles/{article.id}/sections/0/revise", json={"instruction": None})

    get_response = await client.get(f"/api/documents/{document.id}/article")
    body = get_response.json()

    assert body["sections"][0]["content"] == "Revised."
    assert body["evaluation"]["stale"] is True
