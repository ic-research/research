"""Integration test for the full generate -> revise lifecycle, focused on the
byte-identical guarantee (FR-013, FR-015, SC-004): a successful revision
changes only the targeted section, and a failed one changes nothing at all."""


def _make_document_with_note(fake_session):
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
    fake_session.add(Note(document_id=document.id, content="Attention lets the model focus."))
    return document


async def test_successful_revision_changes_only_the_target_section(client, fake_session, monkeypatch):
    from app.api import articles as articles_module
    from app.models.article import Article

    document = _make_document_with_note(fake_session)
    article = Article(
        document_id=document.id,
        title="Draft",
        sections=[
            {"heading": "Intro", "content": "Original intro."},
            {"heading": "Body", "content": "Original body."},
            {"heading": "Conclusion", "content": "Original conclusion."},
        ],
    )
    fake_session.add(article)

    async def fake_revise(notes_content, article_title, article_sections, section_index, instruction):
        return {"status": "complete", "section": {"heading": "Body", "content": "Revised body."}, "error": None}

    monkeypatch.setattr(articles_module, "run_revise_section", fake_revise)

    response = await client.post(f"/api/articles/{article.id}/sections/1/revise", json={"instruction": None})

    assert response.status_code == 200
    sections = response.json()["sections"]
    assert sections[0] == {"heading": "Intro", "content": "Original intro."}
    assert sections[1] == {"heading": "Body", "content": "Revised body."}
    assert sections[2] == {"heading": "Conclusion", "content": "Original conclusion."}


async def test_failed_revision_leaves_every_section_byte_identical(client, fake_session, monkeypatch):
    from app.api import articles as articles_module
    from app.models.article import Article

    document = _make_document_with_note(fake_session)
    original_sections = [
        {"heading": "Intro", "content": "Original intro."},
        {"heading": "Body", "content": "Original body."},
    ]
    article = Article(document_id=document.id, title="Draft", sections=list(original_sections))
    fake_session.add(article)

    async def failing_revise(notes_content, article_title, article_sections, section_index, instruction):
        return {"status": "failed", "section": None, "error": "The model provider timed out."}

    monkeypatch.setattr(articles_module, "run_revise_section", failing_revise)

    response = await client.post(f"/api/articles/{article.id}/sections/0/revise", json={"instruction": None})

    assert response.status_code == 502
    assert article.sections == original_sections  # completely untouched


async def test_out_of_range_revision_leaves_article_untouched(client, fake_session):
    from app.models.article import Article

    document = _make_document_with_note(fake_session)
    original_sections = [{"heading": "Intro", "content": "Original intro."}]
    article = Article(document_id=document.id, title="Draft", sections=list(original_sections))
    fake_session.add(article)

    response = await client.post(f"/api/articles/{article.id}/sections/5/revise", json={"instruction": None})

    assert response.status_code == 404
    assert article.sections == original_sections
    assert article.title == "Draft"
