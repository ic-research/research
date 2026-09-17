"""Accept/discard for article selection-extend leaves content untouched until accept."""
from app.models.article import Article
from tests.factories import make_project


async def test_successful_extend_accept_inserts_suggestion(client, fake_session, monkeypatch):
    from app.api import articles as articles_module

    project = make_project(fake_session)
    article = Article(project_id=project.id, title="Draft", content="Original intro.")
    fake_session.add(article)

    async def fake_extender(note_id, selected_passage, surrounding_context):
        return {"status": "complete", "suggestion": " Extra.", "error": None}

    monkeypatch.setattr(articles_module, "run_note_extender", fake_extender)

    extend = await client.post(
        f"/api/articles/{article.id}/extend",
        json={"selected_passage": "Original intro.", "selection_start": 0, "selection_end": 15},
    )
    assert extend.status_code == 201
    assert article.content == "Original intro."

    accepted = await client.post(f"/api/articles/{article.id}/proposal/accept")
    assert accepted.status_code == 200
    assert article.content == "Original intro. Extra."


async def test_successful_extend_accept_inserts_into_html(client, fake_session, monkeypatch):
    from app.api import articles as articles_module

    project = make_project(fake_session)
    article = Article(project_id=project.id, title="Draft", content="<p>Original intro.</p>")
    fake_session.add(article)

    async def fake_extender(note_id, selected_passage, surrounding_context):
        assert "<p>" not in surrounding_context
        return {"status": "complete", "suggestion": " Extra.", "error": None}

    monkeypatch.setattr(articles_module, "run_note_extender", fake_extender)

    extend = await client.post(
        f"/api/articles/{article.id}/extend",
        json={"selected_passage": "Original intro.", "selection_start": 0, "selection_end": 15},
    )
    assert extend.status_code == 201
    assert article.content == "<p>Original intro.</p>"

    accepted = await client.post(f"/api/articles/{article.id}/proposal/accept")
    assert accepted.status_code == 200
    assert article.content == "<p>Original intro. Extra.</p>"


async def test_failed_extend_leaves_content_byte_identical(client, fake_session, monkeypatch):
    from app.api import articles as articles_module

    project = make_project(fake_session)
    article = Article(project_id=project.id, title="Draft", content="Original intro.")
    fake_session.add(article)

    async def failing_extender(note_id, selected_passage, surrounding_context):
        return {"status": "failed", "suggestion": None, "error": "timeout"}

    monkeypatch.setattr(articles_module, "run_note_extender", failing_extender)

    response = await client.post(
        f"/api/articles/{article.id}/extend",
        json={"selected_passage": "Original intro.", "selection_start": 0, "selection_end": 15},
    )

    assert response.status_code == 502
    assert article.content == "Original intro."
