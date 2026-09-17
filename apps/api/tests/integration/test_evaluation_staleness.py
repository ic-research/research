"""Evaluation report persists through regenerate but is flagged stale (FR-012)."""
import asyncio

from app.models.article import Article
from app.models.evaluation_report import EvaluationReport
from app.models.note import Note
from tests.factories import make_project


def _make_project_with_note(fake_session, notes_content="Attention lets the model focus."):
    project = make_project(fake_session)
    fake_session.add(Note(project_id=project.id, content=notes_content))
    return project


async def test_regenerating_the_article_marks_its_evaluation_stale(client, fake_session, monkeypatch):
    from app.api import articles as articles_module

    project = _make_project_with_note(fake_session)

    async def fake_writer(notes_content):
        return {"status": "complete", "title": "Draft 1", "sections": [{"heading": "H", "content": "C"}], "error": None}

    monkeypatch.setattr(articles_module, "run_article_writer", fake_writer)
    generate_response = await client.post(f"/api/projects/{project.id}/article")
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

    await asyncio.sleep(0.01)

    async def fake_writer_v2(notes_content):
        return {"status": "complete", "title": "Draft 2", "sections": [{"heading": "H2", "content": "C2"}], "error": None}

    monkeypatch.setattr(articles_module, "run_article_writer", fake_writer_v2)
    await client.post(f"/api/projects/{project.id}/article")

    get_response = await client.get(f"/api/projects/{project.id}/article")
    body = get_response.json()

    assert body["title"] == "Draft 2"
    assert body["evaluation"] is not None
    assert body["evaluation"]["overall_assessment"] == "No issues found."
    assert body["evaluation"]["stale"] is True


async def test_editing_the_article_also_marks_the_evaluation_stale(client, fake_session):
    project = _make_project_with_note(fake_session)
    article = Article(project_id=project.id, title="Draft", content="Original.")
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

    await asyncio.sleep(0.01)
    await client.patch(f"/api/articles/{article.id}", json={"content": "Revised."})

    get_response = await client.get(f"/api/projects/{project.id}/article")
    body = get_response.json()

    assert body["content"] == "Revised."
    assert body["evaluation"]["stale"] is True
