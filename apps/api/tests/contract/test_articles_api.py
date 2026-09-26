"""Contract tests for project article generate/get/patch/evaluate/extend."""
import uuid

from app.models.article import Article
from app.models.note import Note
from app.models.source_excerpt import SourceExcerpt
from tests.factories import make_document, make_project

LONG_EXCERPT_A = "Mixture-of-Experts models route tokens to a sparse subset of expert subnetworks."
LONG_EXCERPT_B = "Ternary quantization represents weights using only three discrete levels."


def _make_project_with_notes(fake_session, content="Attention lets the model focus on relevant tokens."):
    project = make_project(fake_session)
    fake_session.add(Note(project_id=project.id, content=content))
    return project


async def test_generate_rejects_project_with_no_notes(client, fake_session):
    project = make_project(fake_session)
    fake_session.add(Note(project_id=project.id, content=""))

    response = await client.post(f"/api/projects/{project.id}/article")

    assert response.status_code == 409
    assert response.json()["error"] == "no_notes"


async def test_generate_creates_a_persisted_article(client, fake_session, monkeypatch):
    from app.api import articles as articles_module

    project = _make_project_with_notes(fake_session)

    async def fake_run_article_writer(notes_content):
        return {
            "status": "complete",
            "title": "Understanding Attention",
            "sections": [{"heading": "Overview", "content": "Attention focuses on relevant tokens."}],
            "error": None,
        }

    monkeypatch.setattr(articles_module, "run_article_writer", fake_run_article_writer)

    response = await client.post(f"/api/projects/{project.id}/article")

    assert response.status_code == 201
    body = response.json()
    assert body["title"] == "Understanding Attention"
    assert "<h2>Overview</h2>" in body["content"]
    assert "Attention focuses on relevant tokens." in body["content"]
    assert body["references"] == []

    get_response = await client.get(f"/api/projects/{project.id}/article")
    assert get_response.status_code == 200
    assert get_response.json()["title"] == "Understanding Attention"


async def test_generate_attaches_a_citation_when_the_draft_echoes_a_source_excerpt(
    client, fake_session, monkeypatch
):
    from app.api import articles as articles_module

    project = _make_project_with_notes(fake_session)
    document = make_document(fake_session, project=project)
    excerpt = SourceExcerpt(
        project_id=project.id, document_id=document.id, page=4, quoted_text=LONG_EXCERPT_A
    )
    fake_session.add(excerpt)

    async def fake_run_article_writer(notes_content):
        return {
            "status": "complete",
            "title": "On Sparse Models",
            "sections": [{"heading": "Overview", "content": LONG_EXCERPT_A}],
            "error": None,
        }

    monkeypatch.setattr(articles_module, "run_article_writer", fake_run_article_writer)

    response = await client.post(f"/api/projects/{project.id}/article")

    assert response.status_code == 201
    body = response.json()
    assert len(body["references"]) == 1
    reference = body["references"][0]
    assert reference["number"] == 1
    assert reference["document_id"] == str(document.id)
    assert reference["page"] == 4
    assert reference["source_excerpt_id"] == str(excerpt.id)
    assert 'data-citation="1"' in body["content"]


async def test_generate_does_not_cite_an_excerpt_the_draft_never_echoes(client, fake_session, monkeypatch):
    from app.api import articles as articles_module

    project = _make_project_with_notes(fake_session)
    document = make_document(fake_session, project=project)
    fake_session.add(
        SourceExcerpt(project_id=project.id, document_id=document.id, page=1, quoted_text=LONG_EXCERPT_A)
    )

    async def fake_run_article_writer(notes_content):
        return {
            "status": "complete",
            "title": "Unrelated Draft",
            "sections": [{"heading": "Overview", "content": "Something completely unrelated."}],
            "error": None,
        }

    monkeypatch.setattr(articles_module, "run_article_writer", fake_run_article_writer)

    response = await client.post(f"/api/projects/{project.id}/article")

    assert response.status_code == 201
    assert response.json()["references"] == []


async def test_regenerate_reassigns_citation_numbers_by_new_appearance_order(
    client, fake_session, monkeypatch
):
    from app.api import articles as articles_module

    project = _make_project_with_notes(fake_session)
    document = make_document(fake_session, project=project)
    excerpt_a = SourceExcerpt(
        project_id=project.id, document_id=document.id, page=1, quoted_text=LONG_EXCERPT_A
    )
    excerpt_b = SourceExcerpt(
        project_id=project.id, document_id=document.id, page=2, quoted_text=LONG_EXCERPT_B
    )
    fake_session.add(excerpt_a)
    fake_session.add(excerpt_b)

    drafts = [
        f"{LONG_EXCERPT_B} {LONG_EXCERPT_A}",  # B appears first
        f"{LONG_EXCERPT_A} {LONG_EXCERPT_B}",  # A appears first on regenerate
    ]

    async def fake_run_article_writer(notes_content):
        return {
            "status": "complete",
            "title": "Draft",
            "sections": [{"heading": "Overview", "content": drafts.pop(0)}],
            "error": None,
        }

    monkeypatch.setattr(articles_module, "run_article_writer", fake_run_article_writer)

    first = await client.post(f"/api/projects/{project.id}/article")
    first_refs = {r["source_excerpt_id"]: r["number"] for r in first.json()["references"]}
    assert first_refs[str(excerpt_b.id)] == 1
    assert first_refs[str(excerpt_a.id)] == 2

    second = await client.post(f"/api/projects/{project.id}/article")
    second_refs = {r["source_excerpt_id"]: r["number"] for r in second.json()["references"]}
    assert second_refs[str(excerpt_a.id)] == 1
    assert second_refs[str(excerpt_b.id)] == 2


async def test_generate_failure_leaves_no_article_created(client, fake_session, monkeypatch):
    from app.api import articles as articles_module

    project = _make_project_with_notes(fake_session)

    async def failing_run_article_writer(notes_content):
        return {"status": "failed", "title": None, "sections": None, "error": "timeout"}

    monkeypatch.setattr(articles_module, "run_article_writer", failing_run_article_writer)

    response = await client.post(f"/api/projects/{project.id}/article")

    assert response.status_code == 502
    assert not any(isinstance(o, Article) for o in fake_session._objects.values())


async def test_get_article_lazily_creates_empty_draft(client, fake_session):
    project = make_project(fake_session)

    response = await client.get(f"/api/projects/{project.id}/article")

    assert response.status_code == 200
    body = response.json()
    assert body["title"] == ""
    assert body["content"] == ""


async def test_patch_article_saves_content(client, fake_session):
    project = make_project(fake_session)
    article = Article(project_id=project.id, title="", content="")
    fake_session.add(article)

    response = await client.patch(
        f"/api/articles/{article.id}",
        json={"title": "My draft", "content": "Hello from the editor."},
    )

    assert response.status_code == 200
    assert article.title == "My draft"
    assert article.content == "Hello from the editor."


async def test_patch_with_a_manually_inserted_citation_adds_it_to_references(client, fake_session):
    project = make_project(fake_session)
    document = make_document(fake_session, project=project)
    article = Article(project_id=project.id, title="Draft", content="<p>My own sentence.</p>")
    fake_session.add(article)
    await fake_session.refresh(article)

    content = (
        "<p>My own sentence."
        f'<span class="citation" data-citation="1" data-doc="{document.id}" data-page="5">[1]</span></p>'
    )
    response = await client.patch(f"/api/articles/{article.id}", json={"content": content})

    assert response.status_code == 200
    assert response.json()["references"] == [
        {"number": 1, "document_id": str(document.id), "page": 5, "snippet": "", "source_excerpt_id": None}
    ]

    removed = await client.patch(f"/api/articles/{article.id}", json={"content": "<p>My own sentence.</p>"})
    assert removed.json()["references"] == []


async def test_patch_with_unchanged_content_keeps_the_evaluation_fresh(client, fake_session, monkeypatch):
    # The editor autosaves on load with byte-identical content; that must not
    # mark an evaluation of this exact draft as stale.
    from app.api import articles as articles_module

    project = make_project(fake_session)
    article = Article(project_id=project.id, title="Draft", content="<p>Same.</p>")
    fake_session.add(article)
    await fake_session.refresh(article)

    async def fake_run_article_evaluator(notes_content, article_title, article_sections):
        return {
            "status": "complete",
            "coverage_gaps": [],
            "unsupported_claims": [],
            "overall_assessment": "Fine.",
            "error": None,
        }

    monkeypatch.setattr(articles_module, "run_article_evaluator", fake_run_article_evaluator)
    await client.post(f"/api/articles/{article.id}/evaluate")

    await client.patch(f"/api/articles/{article.id}", json={"title": "Draft", "content": "<p>Same.</p>"})
    unchanged = await client.get(f"/api/projects/{project.id}/article")
    assert unchanged.json()["evaluation"]["stale"] is False

    await client.patch(f"/api/articles/{article.id}", json={"content": "<p>Edited.</p>"})
    edited = await client.get(f"/api/projects/{project.id}/article")
    assert edited.json()["evaluation"]["stale"] is True


async def test_regenerate_replaces_the_same_article_row(client, fake_session, monkeypatch):
    from app.api import articles as articles_module

    project = _make_project_with_notes(fake_session)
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

    first = await client.post(f"/api/projects/{project.id}/article")
    second = await client.post(f"/api/projects/{project.id}/article")

    assert first.json()["id"] == second.json()["id"]
    assert second.json()["title"] == "Draft 2"
    articles = [o for o in fake_session._objects.values() if isinstance(o, Article)]
    assert len(articles) == 1


async def test_evaluate_returns_report_and_updates_get_response(client, fake_session, monkeypatch):
    from app.api import articles as articles_module

    project = make_project(fake_session)
    article = Article(project_id=project.id, title="Draft", content="## H\n\nC")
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

    get_response = await client.get(f"/api/projects/{project.id}/article")
    assert get_response.json()["evaluation"]["overall_assessment"] == "No issues found."


async def test_evaluate_flags_only_the_factual_claim_without_a_citation(client, fake_session, monkeypatch):
    from app.api import articles as articles_module

    project = make_project(fake_session)
    cited = "Ternary quantization represents weights using only three levels."
    uncited = "Dropless routing increases memory use."
    article = Article(
        project_id=project.id,
        title="Draft",
        content=(
            f"<h2>Overview</h2><p>{cited}"
            '<span class="citation" data-citation="1" data-doc="doc1" data-page="3">[1]</span>'
            f" {uncited}</p>"
        ),
    )
    fake_session.add(article)
    await fake_session.refresh(article)

    async def fake_run_article_evaluator(notes_content, article_title, article_sections):
        # The model says both are factual claims; only the endpoint's own
        # check decides which one lacks a citation.
        return {
            "status": "complete",
            "coverage_gaps": [],
            "unsupported_claims": [],
            "overall_assessment": "Mostly supported.",
            "factual_claims": [cited, uncited],
            "error": None,
        }

    monkeypatch.setattr(articles_module, "run_article_evaluator", fake_run_article_evaluator)

    response = await client.post(f"/api/articles/{article.id}/evaluate")

    assert response.status_code == 200
    assert response.json()["uncited_claims"] == [uncited]
    get_response = await client.get(f"/api/projects/{project.id}/article")
    assert get_response.json()["evaluation"]["uncited_claims"] == [uncited]


async def test_extend_article_does_not_mutate_content(client, fake_session, monkeypatch):
    from app.api import articles as articles_module

    project = make_project(fake_session)
    article = Article(project_id=project.id, title="Draft", content="Original intro.")
    fake_session.add(article)

    async def fake_extender(note_id, selected_passage, surrounding_context):
        return {"status": "complete", "suggestion": " Extra.", "error": None}

    monkeypatch.setattr(articles_module, "run_note_extender", fake_extender)

    response = await client.post(
        f"/api/articles/{article.id}/extend",
        json={"selected_passage": "Original intro.", "selection_start": 0, "selection_end": 15},
    )

    assert response.status_code == 201
    assert article.content == "Original intro."


async def test_evaluate_returns_404_for_unknown_article(client):
    response = await client.post(f"/api/articles/{uuid.uuid4()}/evaluate")
    assert response.status_code == 404
