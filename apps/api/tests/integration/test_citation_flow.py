"""Integration test for the citation pipeline end to end (specs/007-
citations-references, T018/T019): a passage quoted from a PDF through the
real notes/quote endpoint becomes a numbered citation to that paper and page
when a generated draft echoes it. Only the writer LLM is faked — and it only
echoes the notes it is given, so every citation below comes from the
server's own matching, never from the fake (constitution Principle VI)."""

from tests.factories import make_document, make_project

QUOTE_A = "Sparse routing sends each token to only a few experts per layer."
QUOTE_B = "Ternary weights take one of three values, which shrinks the model."


def _echo_notes_writer(articles_module, monkeypatch, *, split_sections: bool = False):
    async def fake_run_article_writer(notes_content):
        paragraphs = [p.strip() for p in notes_content.split("\n") if p.strip()]
        sections = (
            [{"heading": f"Part {i + 1}", "content": p} for i, p in enumerate(paragraphs)]
            if split_sections
            else [{"heading": "Overview", "content": " ".join(paragraphs)}]
        )
        return {"status": "complete", "title": "Draft", "sections": sections, "error": None}

    monkeypatch.setattr(articles_module, "run_article_writer", fake_run_article_writer)


async def test_quoted_passage_becomes_a_citation_to_its_paper_and_page(client, fake_session, monkeypatch):
    from app.api import articles as articles_module

    project = make_project(fake_session)
    document = make_document(fake_session, project=project)
    _echo_notes_writer(articles_module, monkeypatch)

    quoted = await client.post(
        f"/api/projects/{project.id}/notes/quote",
        json={"quoted_text": QUOTE_A, "document_id": str(document.id), "page": 3},
    )
    assert quoted.status_code == 200

    generated = await client.post(f"/api/projects/{project.id}/article")

    assert generated.status_code == 201
    body = generated.json()
    assert [(r["number"], r["document_id"], r["page"]) for r in body["references"]] == [
        (1, str(document.id), 3)
    ]
    assert body["references"][0]["source_excerpt_id"] is not None
    assert f'data-citation="1" data-doc="{document.id}" data-page="3"' in body["content"]


async def test_typed_notes_produce_no_citation(client, fake_session, monkeypatch):
    # The same words typed into notes, not quoted from a PDF, have no source
    # to cite (FR-002, FR-004).
    from app.api import articles as articles_module
    from app.models.note import Note

    project = make_project(fake_session)
    make_document(fake_session, project=project)
    fake_session.add(Note(project_id=project.id, content=QUOTE_A))
    _echo_notes_writer(articles_module, monkeypatch)

    generated = await client.post(f"/api/projects/{project.id}/article")

    assert generated.status_code == 201
    assert generated.json()["references"] == []
    assert "data-citation" not in generated.json()["content"]


async def test_quotes_from_two_papers_get_two_distinct_numbers(client, fake_session, monkeypatch):
    from app.api import articles as articles_module

    project = make_project(fake_session)
    paper_a = make_document(fake_session, project=project)
    paper_b = make_document(fake_session, project=project)
    _echo_notes_writer(articles_module, monkeypatch, split_sections=True)

    for quote, paper, page in [(QUOTE_A, paper_a, 2), (QUOTE_B, paper_b, 4)]:
        response = await client.post(
            f"/api/projects/{project.id}/notes/quote",
            json={"quoted_text": quote, "document_id": str(paper.id), "page": page},
        )
        assert response.status_code == 200

    generated = await client.post(f"/api/projects/{project.id}/article")

    assert generated.status_code == 201
    body = generated.json()
    assert [(r["number"], r["document_id"], r["page"]) for r in body["references"]] == [
        (1, str(paper_a.id), 2),
        (2, str(paper_b.id), 4),
    ]
    content = body["content"]
    assert content.index('data-citation="1"') < content.index('data-citation="2"')
    assert content.count("data-citation=") == 2
