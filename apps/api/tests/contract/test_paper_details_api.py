"""A paper's details for the library: abstract and venue from arXiv and
CrossRef, the full detail read, and editing every detail
(specs/014-paper-library, FR-012, T006). No network: fakes throughout."""

import uuid

import pytest

from app.articles import details_lookup
from app.ingestion.arxiv import ArxivDetails
from app.ingestion.doi import DoiResolution, PdfCandidate, _crossref_abstract, _crossref_venue
from app.models.category import Category, PaperCategory
from app.models.document import Document
from app.models.project_paper import ProjectPaper
from tests.contract.test_document_import_api import Network
from tests.factories import make_document, make_project


@pytest.fixture
def network(monkeypatch, tmp_path):
    return lambda **kwargs: Network(monkeypatch, tmp_path, **kwargs)


def _only_document(fake_session) -> Document:
    [document] = [o for o in fake_session._objects.values() if isinstance(o, Document)]
    return document


# --- Reading CrossRef ---------------------------------------------------------


def test_crossref_abstracts_lose_their_jats_and_heading():
    raw = (
        "<jats:title>Abstract</jats:title><jats:p>Protein structures &amp; their "
        "<jats:italic>folding</jats:italic>\n   are predicted.</jats:p>"
    )
    assert (
        _crossref_abstract({"abstract": raw}) == "Protein structures & their folding are predicted."
    )
    assert _crossref_abstract({"abstract": "<p>Abstract: Short.</p>"}) == "Short."
    assert _crossref_abstract({}) == ""


def test_crossref_venue_is_the_full_name():
    assert _crossref_venue({"container-title": ["Nat.", "Nature"]}) == "Nature"
    assert _crossref_venue({"container-title": ["  Proceedings of\n the ACL "]}) == (
        "Proceedings of the ACL"
    )
    assert _crossref_venue({"container-title": []}) == ""
    assert _crossref_venue({}) == ""


# --- Stored on import ---------------------------------------------------------


async def test_an_arxiv_import_keeps_the_abstract_and_journal(client, fake_session, network):
    network(
        arxiv_details=ArxivDetails(
            title="Attention Is All You Need",
            authors=[{"family": "Vaswani", "given": "Ashish"}],
            year=2017,
            abstract="The dominant sequence transduction models...",
            venue="NeurIPS 2017",
        )
    )
    response = await client.post("/api/library/papers", data={"url": "1706.03762"})
    assert response.status_code == 201
    paper = _only_document(fake_session)
    assert (paper.abstract, paper.venue) == (
        "The dominant sequence transduction models...",
        "NeurIPS 2017",
    )


async def test_a_doi_import_keeps_the_published_venue_and_abstract(client, fake_session, network):
    network(
        resolution=DoiResolution(
            title="Highly accurate protein structure prediction",
            venue="Nature",
            abstract="Proteins are essential to life.",
            candidates=[PdfCandidate("https://www.nature.com/x.pdf", "crossref")],
        )
    )
    response = await client.post("/api/library/papers", data={"url": "10.1038/s41586-021-03819-2"})
    assert response.status_code == 201
    paper = _only_document(fake_session)
    assert (paper.venue, paper.abstract) == ("Nature", "Proteins are essential to life.")


# --- Reading a paper's details -------------------------------------------------


async def test_the_detail_carries_every_detail_its_projects_and_categories(client, fake_session):
    project = make_project(fake_session)
    paper = make_document(
        fake_session,
        project,
        title="Attention Is All You Need",
        authors=[{"family": "Vaswani", "given": "Ashish"}],
        year=2017,
        venue="NeurIPS",
        abstract="Transformers.",
        doi="10.48550/arxiv.1706.03762",
        arxiv_id="1706.03762",
    )
    category = Category(id=uuid.uuid4(), name="Attention")
    fake_session.add(category)
    fake_session.add(PaperCategory(document_id=paper.id, category_id=category.id))

    body = (await client.get(f"/api/documents/{paper.id}")).json()

    assert body["title"] == "Attention Is All You Need"
    assert body["authors"] == [{"family": "Vaswani", "given": "Ashish", "name": None}]
    assert (body["year"], body["venue"], body["abstract"]) == (2017, "NeurIPS", "Transformers.")
    assert (body["doi"], body["arxiv_id"]) == ("10.48550/arxiv.1706.03762", "1706.03762")
    assert body["project_ids"] == [str(project.id)]
    assert body["category_ids"] == [str(category.id)]
    assert body["lookup_pending"] is False


async def test_opening_a_paper_looks_up_details_it_never_had(client, fake_session, monkeypatch):
    scheduled: list = []

    async def fake_retry(document_id, session_factory):
        scheduled.append(document_id)

    monkeypatch.setattr("app.api.documents.retry_paper_in_background", fake_retry)
    older = make_document(fake_session, arxiv_id="2606.26650", authors=[{"family": "Wang"}])
    upload = make_document(fake_session)  # no identifier: nothing to look up

    body = (await client.get(f"/api/documents/{older.id}")).json()
    assert body["lookup_pending"] is True
    assert scheduled == [older.id]
    # Within the cooldown it isn't asked again.
    await client.get(f"/api/documents/{older.id}")
    assert scheduled == [older.id]

    assert (await client.get(f"/api/documents/{upload.id}")).json()["lookup_pending"] is False
    assert scheduled == [older.id]


async def test_the_lookup_fills_only_what_is_unknown(fake_session, monkeypatch):
    async def arxiv(ids):
        return {
            "2606.26650": ArxivDetails(
                title="t", authors=[{"family": "Other"}], year=2020, abstract="Found.", venue=""
            )
        }

    monkeypatch.setattr(details_lookup, "lookup_arxiv_details", arxiv)
    paper = make_document(
        fake_session, arxiv_id="2606.26650", authors=[{"family": "Wang"}], year=2026, venue="Typed"
    )

    await details_lookup.fill_missing_details([paper])

    assert paper.abstract == "Found."
    # What was known or entered stays.
    assert (paper.authors, paper.year, paper.venue) == ([{"family": "Wang"}], 2026, "Typed")
    # Looked up: "" for none, so it isn't asked again.
    assert details_lookup.needs_lookup(paper) is False


async def test_a_crossref_record_without_an_abstract_is_marked_looked_up(fake_session, monkeypatch):
    async def crossref(doi):
        return [{"family": "Jumper"}], 2021, "Nature", ""

    monkeypatch.setattr(details_lookup, "lookup_crossref_details", crossref)
    paper = make_document(fake_session, doi="10.1038/x")

    await details_lookup.fill_missing_details([paper])

    assert (paper.venue, paper.abstract) == ("Nature", "")
    assert details_lookup.needs_lookup(paper) is False


# --- Editing ------------------------------------------------------------------


async def _patch(client, paper, **body):
    return await client.patch(f"/api/documents/{paper.id}", json=body)


async def test_venue_and_abstract_are_set_and_cleared(client, fake_session):
    paper = make_document(fake_session)
    response = await _patch(client, paper, venue="  NeurIPS\n 2017 ", abstract="Two\n\nparagraphs.")
    assert response.status_code == 200
    assert (paper.venue, paper.abstract) == ("NeurIPS 2017", "Two paragraphs.")

    await _patch(client, paper, venue=None, abstract="")
    # Cleared by hand is "none", never "not looked up".
    assert (paper.venue, paper.abstract) == ("", "")


@pytest.mark.parametrize("field, limit", [("venue", 300), ("abstract", 10000)])
async def test_overlong_details_are_refused(client, fake_session, field, limit):
    paper = make_document(fake_session)
    response = await _patch(client, paper, **{field: "x" * (limit + 1)})
    assert response.status_code == 422
    assert response.json()["error"] == f"invalid_{field}"
    assert getattr(paper, field) is None


async def test_identifiers_are_normalised_validated_and_clearable(client, fake_session):
    paper = make_document(fake_session)

    await _patch(
        client,
        paper,
        doi="https://doi.org/10.1038/S41586-021-03819-2",
        arxiv_id="arXiv:1706.03762v7",
    )
    assert (paper.doi, paper.arxiv_id) == ("10.1038/s41586-021-03819-2", "1706.03762")

    for body, error in (
        ({"doi": "not a doi"}, "invalid_doi"),
        ({"arxiv_id": "12345"}, "invalid_arxiv_id"),
    ):
        response = await _patch(client, paper, **body)
        assert (response.status_code, response.json()["error"]) == (422, error)
    assert paper.doi == "10.1038/s41586-021-03819-2"

    await _patch(client, paper, doi="", arxiv_id=None)
    assert (paper.doi, paper.arxiv_id) == (None, None)


async def test_an_identifier_another_paper_has_is_refused(client, fake_session):
    other = make_document(fake_session, title="AlphaFold", doi="10.1038/s41586-021-03819-2")
    paper = make_document(fake_session, title="Mine")

    response = await _patch(client, paper, doi="10.1038/s41586-021-03819-2")

    assert response.status_code == 409
    assert response.json()["error"] == "identifier_in_use"
    assert response.json()["document_id"] == str(other.id)
    assert paper.doi is None
    # Its own identifier sent again is fine.
    assert (await _patch(client, other, doi="10.1038/s41586-021-03819-2")).status_code == 200


async def test_details_changes_dont_touch_memberships(client, fake_session):
    project = make_project(fake_session)
    paper = make_document(fake_session, project)
    await _patch(client, paper, venue="ICML")
    members = [o for o in fake_session._objects.values() if isinstance(o, ProjectPaper)]
    assert [(m.project_id, m.document_id) for m in members] == [(project.id, paper.id)]
