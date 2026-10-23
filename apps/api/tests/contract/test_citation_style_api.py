"""The article's citation style switch and what every article response
carries for displaying citations (specs/011-author-year-citations, T007),
including the one-time lookup of authors for older imports."""

import asyncio
from datetime import UTC, datetime

import pytest

from app.ingestion.arxiv import ArxivDetails
from app.models.article import Article
from tests.factories import make_document, make_project

CONTENT = (
    '<p>Attention suffices.<span class="citation" data-citation="1" data-doc="{a}" '
    'data-page="3">[1]</span> Heads differ.<span class="citation" data-citation="2" '
    'data-doc="{b}" data-page="5">[2]</span></p>'
)
VASWANI = [{"family": "Vaswani", "given": "Ashish"}, {"family": "Shazeer", "given": "Noam"}]


def article_citing(fake_session, project, a, b, style="numbered"):
    references = [
        {
            "number": 1,
            "document_id": str(a.id),
            "page": 3,
            "snippet": "",
            "source_excerpt_id": None,
        },
        {
            "number": 2,
            "document_id": str(b.id),
            "page": 5,
            "snippet": "",
            "source_excerpt_id": None,
        },
    ]
    article = Article(
        project_id=project.id,
        title="Draft",
        content=CONTENT.format(a=a.id, b=b.id),
        references=references,
        citation_style=style,
        updated_at=datetime(2026, 10, 1, tzinfo=UTC),
    )
    fake_session.add(article)
    return article


@pytest.fixture
def lookups(monkeypatch):
    """Fakes for both details services, recording what was asked."""
    from app.articles import details_lookup

    class Lookups:
        arxiv_calls: list[list[str]] = []
        crossref_calls: list[str] = []
        arxiv_answer: dict | None = {}
        crossref_answers: dict = {}
        crossref_seconds: dict = {}

    state = Lookups()
    state.arxiv_calls, state.crossref_calls = [], []

    async def fake_arxiv(ids):
        state.arxiv_calls.append(list(ids))
        return state.arxiv_answer

    async def fake_crossref(doi):
        state.crossref_calls.append(doi)
        await asyncio.sleep(state.crossref_seconds.get(doi, 0))
        return state.crossref_answers.get(doi, ([], None))

    monkeypatch.setattr(details_lookup, "lookup_arxiv_details", fake_arxiv)
    monkeypatch.setattr(details_lookup, "lookup_crossref_details", fake_crossref)
    return state


async def patch_style(client, article, style):
    return await client.patch(f"/api/articles/{article.id}", json={"citation_style": style})


# Display ---------------------------------------------------------------------


async def test_every_article_response_carries_names_and_numbered_entries(client, fake_session):
    project = make_project(fake_session)
    a = make_document(fake_session, project, title="Attention", authors=VASWANI, year=2017)
    b = make_document(fake_session, project, title="Uploaded paper")
    uncited = make_document(
        fake_session, project, title="Unused", authors=[{"family": "Lee"}], year=2019
    )
    article_citing(fake_session, project, a, b)

    body = (await client.get(f"/api/projects/{project.id}/article")).json()

    assert body["citation_style"] == "numbered"
    assert body["citation_display"]["names"] == {
        str(a.id): "Vaswani & Shazeer, 2017",
        str(b.id): '"Uploaded paper," n.d.',
        str(uncited.id): "Lee, 2019",
    }
    entries = body["citation_display"]["entries"]
    assert [(e["label"], e["page"], e["document_id"]) for e in entries] == [
        ("[1]", 3, str(a.id)),
        ("[2]", 5, str(b.id)),
    ]
    assert [e["missing_details"] for e in entries] == [False, True]


# The switch ------------------------------------------------------------------


async def test_switching_to_author_year_changes_only_the_display(client, fake_session, lookups):
    project = make_project(fake_session)
    a = make_document(fake_session, project, title="Attention", authors=VASWANI, year=2017)
    b = make_document(fake_session, project, title="Another", authors=[{"family": "Ng"}], year=2020)
    article = article_citing(fake_session, project, a, b)
    content, references, updated = article.content, list(article.references), article.updated_at

    response = await patch_style(client, article, "author_year")

    assert response.status_code == 200
    body = response.json()
    assert body["citation_style"] == "author_year"
    assert (body["content"], article.content) == (content, content)
    assert article.references == references
    # Not an edit: the evaluation isn't made stale by a style switch.
    assert article.updated_at == updated
    entries = body["citation_display"]["entries"]
    assert [e["document_id"] for e in entries] == [str(b.id), str(a.id)]  # Ng before Vaswani
    assert [e["label"] for e in entries] == [None, None]
    # Nothing needed looking up: both papers' details are known.
    assert (lookups.arxiv_calls, lookups.crossref_calls) == ([], [])


async def test_switching_back_gives_the_same_numbers(client, fake_session, lookups):
    project = make_project(fake_session)
    a = make_document(fake_session, project, authors=VASWANI, year=2017)
    b = make_document(fake_session, project, authors=[{"family": "Ng"}], year=2020)
    article = article_citing(fake_session, project, a, b)
    before = (await client.get(f"/api/projects/{project.id}/article")).json()

    await patch_style(client, article, "author_year")
    after = (await patch_style(client, article, "numbered")).json()

    assert after["citation_style"] == "numbered"
    assert after["content"] == before["content"]
    assert after["references"] == before["references"]
    assert after["citation_display"] == before["citation_display"]


async def test_an_unknown_style_is_rejected_and_changes_nothing(client, fake_session):
    project = make_project(fake_session)
    a = make_document(fake_session, project)
    article = article_citing(fake_session, project, a, a)

    response = await patch_style(client, article, "mla")

    assert response.status_code == 422
    assert article.citation_style == "numbered"


async def test_an_autosave_keeps_the_style(client, fake_session, lookups):
    project = make_project(fake_session)
    a = make_document(fake_session, project, authors=VASWANI, year=2017)
    article = article_citing(fake_session, project, a, a, style="author_year")

    response = await client.patch(f"/api/articles/{article.id}", json={"title": "Renamed"})

    assert response.json()["citation_style"] == "author_year"
    assert lookups.arxiv_calls == []


# The one-time lookup (FR-007) -------------------------------------------------


async def test_switching_looks_up_older_imports_only(client, fake_session, lookups):
    project = make_project(fake_session)
    arxiv_import = make_document(fake_session, project, title="Attention", arxiv_id="1706.03762")
    doi_import = make_document(fake_session, project, title="AlphaFold", doi="10.1038/x")
    upload = make_document(fake_session, project, title="Uploaded")
    known = make_document(
        fake_session,
        project,
        title="Known",
        doi="10.1/known",
        authors=[{"family": "Ng"}],
        year=2020,
        # Already looked up for everything (spec 014 added the abstract).
        abstract="",
    )
    elsewhere = make_document(fake_session, make_project(fake_session), doi="10.1/elsewhere")
    article = article_citing(fake_session, project, arxiv_import, doi_import)
    lookups.arxiv_answer = {"1706.03762": ArxivDetails(title="t", authors=VASWANI, year=2017)}
    lookups.crossref_answers = {"10.1038/x": ([{"family": "Jumper", "given": "John"}], 2021)}

    body = (await patch_style(client, article, "author_year")).json()

    assert lookups.arxiv_calls == [["1706.03762"]]
    assert lookups.crossref_calls == ["10.1038/x"]
    assert (arxiv_import.authors, arxiv_import.year) == (VASWANI, 2017)
    assert (doi_import.authors, doi_import.year) == ([{"family": "Jumper", "given": "John"}], 2021)
    # Never looked up: an upload has no id, and the others are known or elsewhere.
    assert upload.authors is None and elsewhere.authors is None
    assert known.authors == [{"family": "Ng"}]
    assert body["citation_display"]["names"][str(arxiv_import.id)] == "Vaswani & Shazeer, 2017"
    assert body["citation_display"]["names"][str(doi_import.id)] == "Jumper, 2021"


async def test_an_answered_lookup_is_never_repeated(client, fake_session, lookups):
    project = make_project(fake_session)
    unknown_to_arxiv = make_document(fake_session, project, arxiv_id="2999.99999")
    not_in_crossref = make_document(fake_session, project, doi="10.5281/zenodo.1")
    article = article_citing(fake_session, project, unknown_to_arxiv, not_in_crossref)
    lookups.arxiv_answer = {}  # arXiv answered, doesn't know it
    lookups.crossref_answers = {"10.5281/zenodo.1": ([], None)}  # CrossRef has no record

    await patch_style(client, article, "author_year")
    # [] means "looked up, none listed": still the title fallback, but done.
    assert (unknown_to_arxiv.authors, not_in_crossref.authors) == ([], [])

    await patch_style(client, article, "numbered")
    await patch_style(client, article, "author_year")
    assert lookups.arxiv_calls == [["2999.99999"]]
    assert lookups.crossref_calls == ["10.5281/zenodo.1"]


async def test_an_unreachable_service_is_retried_on_the_next_switch(client, fake_session, lookups):
    project = make_project(fake_session)
    paper = make_document(fake_session, project, arxiv_id="1706.03762")
    article = article_citing(fake_session, project, paper, paper)
    lookups.arxiv_answer = None  # throttled or down

    await patch_style(client, article, "author_year")
    assert paper.authors is None

    lookups.arxiv_answer = {"1706.03762": ArxivDetails(authors=VASWANI, year=2017)}
    await patch_style(client, article, "numbered")
    await patch_style(client, article, "author_year")
    assert len(lookups.arxiv_calls) == 2
    assert paper.authors == VASWANI


async def test_an_unreachable_crossref_is_retried_too(client, fake_session, lookups):
    project = make_project(fake_session)
    paper = make_document(fake_session, project, doi="10.1038/x")
    article = article_citing(fake_session, project, paper, paper)
    lookups.crossref_answers = {"10.1038/x": None}  # down

    await patch_style(client, article, "author_year")
    assert paper.authors is None

    lookups.crossref_answers = {"10.1038/x": ([{"family": "Jumper"}], 2021)}
    await patch_style(client, article, "numbered")
    await patch_style(client, article, "author_year")
    assert lookups.crossref_calls == ["10.1038/x", "10.1038/x"]
    assert (paper.authors, paper.year) == ([{"family": "Jumper"}], 2021)


async def test_a_paper_arxiv_doesnt_know_falls_back_on_its_doi(client, fake_session, lookups):
    project = make_project(fake_session)
    paper = make_document(fake_session, project, arxiv_id="2302.04668", doi="10.46298/lmcs")
    article = article_citing(fake_session, project, paper, paper)
    lookups.arxiv_answer = {}
    lookups.crossref_answers = {"10.46298/lmcs": ([{"family": "van Gool", "given": "Sam"}], 2024)}

    await patch_style(client, article, "author_year")

    assert lookups.crossref_calls == ["10.46298/lmcs"]
    assert (paper.authors, paper.year) == ([{"family": "van Gool", "given": "Sam"}], 2024)


async def test_a_known_year_is_kept(client, fake_session, lookups):
    project = make_project(fake_session)
    paper = make_document(fake_session, project, doi="10.1/x", year=2015)
    article = article_citing(fake_session, project, paper, paper)
    lookups.crossref_answers = {"10.1/x": ([{"family": "Ng"}], 2016)}

    await patch_style(client, article, "author_year")

    assert (paper.authors, paper.year) == ([{"family": "Ng"}], 2015)


async def test_a_slow_lookup_stops_at_its_deadline_and_keeps_what_it_found(
    client, fake_session, lookups, monkeypatch
):
    from app.articles import details_lookup

    monkeypatch.setattr(details_lookup, "LOOKUP_SECONDS", 0.3)
    project = make_project(fake_session)
    fast = make_document(fake_session, project, title="Fast", doi="10.1/fast")
    slow = make_document(fake_session, project, title="Slow paper", doi="10.1/slow")
    article = article_citing(fake_session, project, fast, slow)
    lookups.crossref_answers = {
        "10.1/fast": ([{"family": "Ng"}], 2020),
        "10.1/slow": ([{"family": "Lee"}], 2021),
    }
    lookups.crossref_seconds = {"10.1/slow": 5}

    started = asyncio.get_running_loop().time()
    response = await patch_style(client, article, "author_year")

    assert asyncio.get_running_loop().time() - started < 2
    assert response.status_code == 200
    assert article.citation_style == "author_year"
    assert fast.authors == [{"family": "Ng"}]
    assert slow.authors is None  # retried on the next switch
    names = response.json()["citation_display"]["names"]
    assert names[str(slow.id)] == '"Slow paper," n.d.'


async def test_switching_to_numbered_looks_nothing_up(client, fake_session, lookups):
    project = make_project(fake_session)
    paper = make_document(fake_session, project, arxiv_id="1706.03762")
    article = article_citing(fake_session, project, paper, paper, style="author_year")

    await patch_style(client, article, "numbered")
    await patch_style(client, article, "numbered")

    assert lookups.arxiv_calls == []


# Exports read like the editor (T009) -------------------------------------------


async def test_exports_use_the_articles_style_and_end_with_references(client, fake_session):
    import io as _io

    from docx import Document as DocxDocument

    project = make_project(fake_session)
    a = make_document(fake_session, project, title="Attention", authors=VASWANI, year=2017)
    b = make_document(fake_session, project, title="Uploaded paper")
    article = article_citing(fake_session, project, a, b, style="author_year")

    md = (await client.get(f"/api/articles/{article.id}/export?format=md")).text
    assert "Attention suffices. (Vaswani & Shazeer, 2017, p. 3)" in md
    assert 'Heads differ. ("Uploaded paper," n.d., p. 5)' in md
    references = md.split("## References\n\n")[1].split("\n\n")
    assert references[0] == "Uploaded paper. (n.d.)."
    assert references[1].startswith("Vaswani, A., & Shazeer, N. (2017). Attention.")

    response = await client.get(f"/api/articles/{article.id}/export?format=docx")
    texts = [p.text for p in DocxDocument(_io.BytesIO(response.content)).paragraphs]
    assert any("(Vaswani & Shazeer, 2017, p. 3)" in t for t in texts)
    assert "References" in texts

    await patch_style(client, article, "numbered")
    md = (await client.get(f"/api/articles/{article.id}/export?format=md")).text
    assert "Attention suffices.\\[1\\]" in md
    assert md.split("## References\n\n")[1].startswith("\\[1\\] Vaswani")


# Retrying on load (spec 011 follow-up): a paper whose lookup found the
# service unreachable is tried again when an author-year article loads, after
# the response, and the response says so (`lookup_pending`).


async def load(client, project):
    return (await client.get(f"/api/projects/{project.id}/article")).json()


async def test_loading_an_author_year_article_retries_unknown_papers_after_answering(
    client, fake_session, lookups
):
    project = make_project(fake_session)
    paper = make_document(fake_session, project, title="Attention", arxiv_id="1706.03762")
    upload = make_document(fake_session, project, title="Uploaded")
    article_citing(fake_session, project, paper, upload, style="author_year")
    lookups.arxiv_answer = {"1706.03762": ArxivDetails(authors=VASWANI, year=2017)}

    first = await load(client, project)

    # The response didn't wait: it still reads the title, and says a lookup
    # is under way so the page can fetch the article again.
    assert first["citation_display"]["names"][str(paper.id)] == '"Attention," n.d.'
    assert first["citation_display"]["lookup_pending"] is True
    # The lookup ran after it, for the imported paper only.
    assert lookups.arxiv_calls == [["1706.03762"]]
    assert (paper.authors, paper.year) == (VASWANI, 2017)
    assert upload.authors is None

    second = await load(client, project)
    assert second["citation_display"]["names"][str(paper.id)] == "Vaswani & Shazeer, 2017"
    assert second["citation_display"]["lookup_pending"] is False
    assert lookups.arxiv_calls == [["1706.03762"]]  # found: never asked again


async def test_a_numbered_article_looks_nothing_up_on_load(client, fake_session, lookups):
    project = make_project(fake_session)
    paper = make_document(fake_session, project, arxiv_id="1706.03762")
    article_citing(fake_session, project, paper, paper, style="numbered")

    body = await load(client, project)

    assert body["citation_display"]["lookup_pending"] is False
    assert lookups.arxiv_calls == []


async def test_a_paper_still_unreachable_is_not_asked_again_until_the_cooldown(
    client, fake_session, lookups, monkeypatch
):
    from app.articles import details_lookup

    project = make_project(fake_session)
    paper = make_document(fake_session, project, arxiv_id="1706.03762")
    article_citing(fake_session, project, paper, paper, style="author_year")
    lookups.arxiv_answer = None  # throttled

    await load(client, project)
    again = await load(client, project)

    assert lookups.arxiv_calls == [["1706.03762"]]
    assert paper.authors is None
    # Nothing is running and nothing was started: no reason to fetch again.
    assert again["citation_display"]["lookup_pending"] is False

    monkeypatch.setattr(details_lookup, "RETRY_COOLDOWN_SECONDS", 0.0)
    lookups.arxiv_answer = {"1706.03762": ArxivDetails(authors=VASWANI, year=2017)}
    await load(client, project)
    assert len(lookups.arxiv_calls) == 2
    assert paper.authors == VASWANI


async def test_a_failed_switch_lookup_counts_toward_the_cooldown(client, fake_session, lookups):
    project = make_project(fake_session)
    paper = make_document(fake_session, project, doi="10.1038/x")
    article = article_citing(fake_session, project, paper, paper)
    lookups.crossref_answers = {"10.1038/x": None}  # down

    await patch_style(client, article, "author_year")
    body = await load(client, project)

    # The switch just tried; loading straight after doesn't ask again.
    assert lookups.crossref_calls == ["10.1038/x"]
    assert body["citation_display"]["lookup_pending"] is False


async def test_a_lookup_already_running_is_reported_and_not_started_twice(
    client, fake_session, lookups
):
    from app.articles import details_lookup

    project = make_project(fake_session)
    paper = make_document(fake_session, project, arxiv_id="1706.03762")
    article_citing(fake_session, project, paper, paper, style="author_year")
    # Another load's lookup is under way (and has marked the paper tried).
    details_lookup._running.add(str(project.id))
    details_lookup.mark_tried([paper])

    body = await load(client, project)

    assert body["citation_display"]["lookup_pending"] is True
    assert lookups.arxiv_calls == []


async def test_a_failing_background_lookup_leaves_the_load_unharmed(
    client, fake_session, monkeypatch, caplog
):
    from app.articles import details_lookup

    async def broken(ids):
        raise RuntimeError("arXiv parser blew up")

    monkeypatch.setattr(details_lookup, "lookup_arxiv_details", broken)
    project = make_project(fake_session)
    paper = make_document(fake_session, project, title="Attention", arxiv_id="1706.03762")
    article_citing(fake_session, project, paper, paper, style="author_year")

    response = await client.get(f"/api/projects/{project.id}/article")

    assert response.status_code == 200
    assert paper.authors is None
    assert not details_lookup.lookup_running(project.id)
    assert "Background details lookup failed" in caplog.text
