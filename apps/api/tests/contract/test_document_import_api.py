"""Contract tests for importing a paper by arXiv reference or DOI through
POST /api/projects/{id}/documents (specs/009-arxiv-doi-import). T011: the
duplicate check. T012: the success response and every error code in
plan.md's error contract. Lookups and downloads are faked at the
importer's seams and counted, so "stops before downloading" and "nothing
was added" are asserted, not assumed."""

import asyncio
import io

import pytest

from app.ingestion.arxiv import ArxivDetails, ArxivError
from app.ingestion.doi import DoiLookupUnreachable, DoiNotFound, DoiResolution, PdfCandidate
from app.ingestion.pdf_fetch import PdfFetchError
from app.models.document import Document
from tests.factories import make_document, make_project

PDF = b"%PDF-1.7 fixture"
DOI = "10.46298/lmcs-20(1:8)2024"


class Network:
    def __init__(
        self,
        monkeypatch,
        tmp_path,
        resolution=None,
        pdfs=None,
        arxiv=None,
        lookup_seconds=0.0,
        download_seconds=0.0,
        arxiv_details=None,
    ):
        """`resolution` may be an exception to raise; `pdfs` maps a URL to a
        PdfFetchError kind (default: every URL is a PDF); `arxiv` may be an
        ArxivError to raise. The *_seconds make a slow source."""
        from app.api import documents as documents_module
        from app.ingestion import importer as importer_module

        self.resolution = resolution or DoiResolution(title="Published title")
        self.lookups: list[str] = []
        self.downloads: list[str] = []
        self.enqueued: list[str] = []

        async def resolve_doi(doi):
            self.lookups.append(doi)
            await asyncio.sleep(lookup_seconds)
            if isinstance(self.resolution, Exception):
                raise self.resolution
            return self.resolution

        async def fetch_pdf(url):
            self.downloads.append(url)
            await asyncio.sleep(download_seconds)
            kind = (pdfs or {}).get(url)
            if kind:
                raise PdfFetchError(kind, f"fake {kind}")
            return PDF

        async def fetch_arxiv_pdf(arxiv_id):
            self.downloads.append(f"arxiv:{arxiv_id}")
            await asyncio.sleep(download_seconds)
            if arxiv is not None:
                raise arxiv
            return PDF, arxiv_details or ArxivDetails(title=f"arXiv paper {arxiv_id}")

        async def enqueue(document_id, file_bytes, filename):
            self.enqueued.append(filename)

        monkeypatch.setattr(importer_module, "resolve_doi", resolve_doi)
        monkeypatch.setattr(importer_module, "fetch_pdf", fetch_pdf)
        monkeypatch.setattr(importer_module, "fetch_arxiv_pdf", fetch_arxiv_pdf)
        monkeypatch.setattr(documents_module, "enqueue_ingestion_job", enqueue)
        monkeypatch.setattr(documents_module, "_ORIGINALS_DIR", tmp_path)


@pytest.fixture
def network(monkeypatch, tmp_path):
    return lambda **kwargs: Network(monkeypatch, tmp_path, **kwargs)


async def add(client, project, pasted):
    return await client.post(f"/api/projects/{project.id}/documents", data={"url": pasted})


def documents_in(fake_session, project):
    # A project's papers are its memberships (specs/014-paper-library).
    from app.models.project_paper import ProjectPaper

    members = {
        o.document_id
        for o in fake_session._objects.values()
        if isinstance(o, ProjectPaper) and o.project_id == project.id
    }
    return [o for o in fake_session._objects.values() if isinstance(o, Document) and o.id in members]


async def test_an_arxiv_import_stores_its_unversioned_id(client, fake_session, network):
    net = network()
    project = make_project(fake_session)

    response = await add(client, project, "https://arxiv.org/abs/1706.03762v5")

    assert response.status_code == 201
    [document] = documents_in(fake_session, project)
    assert (document.arxiv_id, document.doi) == ("1706.03762", None)
    assert net.downloads == ["arxiv:1706.03762v5"]


async def test_the_same_arxiv_paper_twice_stops_before_downloading(client, fake_session, network):
    net = network()
    project = make_project(fake_session)
    first = await add(client, project, "1706.03762")

    second = await add(client, project, "https://arxiv.org/abs/1706.03762v2")  # other version

    assert second.status_code == 409
    body = second.json()
    assert body["error"] == "already_in_project"
    assert body["document_id"] == first.json()["id"]
    assert body["title"] == "arXiv paper 1706.03762"
    assert "is already in this project" in body["message"]
    assert net.downloads == ["arxiv:1706.03762"]  # only the first import downloaded
    assert len(documents_in(fake_session, project)) == 1


async def test_the_same_doi_twice_stops_before_the_lookup(client, fake_session, network):
    net = network(
        resolution=DoiResolution(title="T", candidates=[PdfCandidate("https://j/pdf", "crossref")])
    )
    project = make_project(fake_session)
    assert (await add(client, project, DOI)).status_code == 201

    again = await add(client, project, f"https://doi.org/{DOI.upper()}")

    assert again.status_code == 409
    assert net.lookups == [DOI.lower()]  # the second import never looked it up
    assert net.downloads == ["https://j/pdf"]


async def test_a_doi_whose_preprint_is_already_here_stops_after_the_lookup(
    client, fake_session, network
):
    net = network(
        resolution=DoiResolution(
            title="Published",
            candidates=[PdfCandidate("https://j/pdf", "crossref")],
            preprint_arxiv_id="2302.04668v2",
        )
    )
    project = make_project(fake_session)
    existing = make_document(
        fake_session, project=project, title="The preprint", arxiv_id="2302.04668"
    )

    response = await add(client, project, DOI)

    assert response.status_code == 409
    assert response.json()["document_id"] == str(existing.id)
    assert net.lookups == [DOI.lower()]
    assert net.downloads == []  # stopped between the lookup and the download


async def test_pasting_the_arxiv_link_of_a_paper_imported_by_doi_is_a_duplicate(
    client, fake_session, network
):
    network(
        resolution=DoiResolution(
            title="Published",
            candidates=[PdfCandidate("https://j/pdf", "crossref")],
            preprint_arxiv_id="2302.04668v2",
        )
    )
    project = make_project(fake_session)
    assert (await add(client, project, DOI)).status_code == 201
    [imported] = documents_in(fake_session, project)
    assert (imported.arxiv_id, imported.doi) == ("2302.04668", DOI.lower())

    response = await add(client, project, "https://arxiv.org/abs/2302.04668")

    assert response.status_code == 409


async def test_arxivs_own_doi_matches_the_arxiv_paper(client, fake_session, network):
    net = network()
    project = make_project(fake_session)
    make_document(fake_session, project=project, arxiv_id="1706.03762")

    response = await add(client, project, "10.48550/arXiv.1706.03762")

    assert response.status_code == 409
    assert net.downloads == []


async def test_the_same_paper_in_another_project_is_added_from_the_library(
    client, fake_session, network
):
    """One library (specs/014-paper-library, FR-003): no second copy, the
    existing paper joins the other project."""
    net = network()
    first_project = make_project(fake_session)
    other_project = make_project(fake_session)
    existing = make_document(fake_session, project=first_project, arxiv_id="1706.03762")

    response = await add(client, other_project, "1706.03762")

    assert response.status_code == 200
    body = response.json()
    assert body["id"] == str(existing.id)
    assert "already in your library" in body["import_note"]
    assert sorted(body["project_ids"]) == sorted([str(first_project.id), str(other_project.id)])
    assert [d.id for d in documents_in(fake_session, other_project)] == [existing.id]
    assert len([o for o in fake_session._objects.values() if isinstance(o, Document)]) == 1
    assert net.downloads == []


async def test_an_identical_file_is_recognised_whatever_its_name(client, fake_session, network):
    network()
    project = make_project(fake_session)
    other = make_project(fake_session)

    def upload(name):
        return {"file": (name, io.BytesIO(PDF), "application/pdf")}

    first = await client.post(f"/api/projects/{project.id}/documents", files=upload("a.pdf"))
    assert first.status_code == 201
    again = await client.post(f"/api/projects/{project.id}/documents", files=upload("b.pdf"))
    assert again.status_code == 409
    assert again.json()["error"] == "already_in_project"
    elsewhere = await client.post(f"/api/projects/{other.id}/documents", files=upload("c.pdf"))
    assert elsewhere.status_code == 200
    assert elsewhere.json()["id"] == first.json()["id"]
    assert len([o for o in fake_session._objects.values() if isinstance(o, Document)]) == 1

    # An import whose PDF is the same file is the same paper too.
    assert (await add(client, project, "1706.03762")).status_code == 409


# --- T012: success response and the error contract --------------------------


async def test_a_doi_import_is_added_under_its_published_title(client, fake_session, network):
    net = network(
        resolution=DoiResolution(
            title="Deciding Equations in the Time Warp Algebra",
            candidates=[PdfCandidate("https://lmcs.episciences.org/12948/pdf", "crossref")],
            preprint_arxiv_id="2302.04668v2",
        )
    )
    project = make_project(fake_session)

    response = await add(client, project, f"https://doi.org/{DOI}")

    assert response.status_code == 201
    body = response.json()
    assert body["title"] == "Deciding Equations in the Time Warp Algebra"
    assert body["ingestion_status"] == "processing"
    assert body["import_note"] is None  # the published version was used
    [document] = documents_in(fake_session, project)
    assert document.source_filename == "10.46298_lmcs-20_1_8_2024.pdf"
    assert (document.arxiv_id, document.doi) == ("2302.04668", DOI.lower())
    assert net.enqueued == ["10.46298_lmcs-20_1_8_2024.pdf"]  # ingestion started


async def test_a_preprint_import_tells_the_researcher_once(client, fake_session, network):
    network(
        resolution=DoiResolution(
            title="Published title",
            candidates=[PdfCandidate("https://publisher/pdf", "crossref")],
            preprint_arxiv_id="2302.04668",
        ),
        pdfs={"https://publisher/pdf": "not_pdf"},  # a login page
    )
    project = make_project(fake_session)

    response = await add(client, project, DOI)

    assert response.status_code == 201
    body = response.json()
    assert body["title"] == "arXiv paper 2302.04668"  # the preprint's own title
    assert "preprint" in body["import_note"]
    listed = await client.get(f"/api/projects/{project.id}/documents")
    assert listed.json()[0]["import_note"] is None  # not stored: shown once


@pytest.mark.parametrize(
    "pasted, setup, status, error",
    [
        ("http://example.com/paper.pdf", {}, 422, "unsupported_url"),
        ("10.1038", {}, 422, "unsupported_url"),
        ("10.9999/nope", {"resolution": DoiNotFound("10.9999/nope")}, 422, "doi_not_found"),
        (DOI, {"resolution": DoiLookupUnreachable(DOI)}, 502, "source_unreachable"),
        (DOI, {"resolution": DoiResolution(title="Paywalled")}, 422, "no_open_access"),
        (
            DOI,
            {
                "resolution": DoiResolution(
                    title="T", candidates=[PdfCandidate("https://p/pdf", "crossref")]
                ),
                "pdfs": {"https://p/pdf": "not_pdf"},
            },
            422,
            "no_open_access",
        ),
        (
            DOI,
            {
                "resolution": DoiResolution(
                    title="T", candidates=[PdfCandidate("https://p/pdf", "crossref")]
                ),
                "pdfs": {"https://p/pdf": "unreachable"},
            },
            502,
            "source_unreachable",
        ),
        (
            DOI,
            {
                "resolution": DoiResolution(
                    title="T", candidates=[PdfCandidate("https://p/pdf", "crossref")]
                ),
                "pdfs": {"https://p/pdf": "too_large"},
            },
            422,
            "file_too_large",
        ),
        (
            "1706.03762",
            {"arxiv": ArxivError("download_failed", "Could not download that paper from arXiv.")},
            502,
            "download_failed",
        ),
        (
            "1706.03762",
            {"arxiv": ArxivError("file_too_large", "Document exceeds the 20MB limit.")},
            422,
            "file_too_large",
        ),
    ],
)
async def test_every_failure_follows_the_error_contract_and_adds_nothing(
    client, fake_session, network, pasted, setup, status, error
):
    net = network(**setup)
    project = make_project(fake_session)

    response = await add(client, project, pasted)

    assert response.status_code == status
    body = response.json()
    assert body["error"] == error
    assert body["message"]
    if error == "file_too_large":
        assert body["limit"] == "20MB"
    assert documents_in(fake_session, project) == []
    assert net.enqueued == []


async def test_an_imported_pdf_over_the_page_limit_is_rejected(
    client, fake_session, network, monkeypatch
):
    from app.api import documents as documents_module

    network()
    monkeypatch.setattr(documents_module, "_estimate_page_count", lambda data, name: 250)
    project = make_project(fake_session)

    response = await add(client, project, "1706.03762")

    assert response.status_code == 422
    assert response.json()["error"] == "too_many_pages"
    assert documents_in(fake_session, project) == []


async def test_a_publisher_link_imports_the_doi_it_contains(client, fake_session, network):
    # Follow-up: the link is only read for its DOI; the lookup and download
    # go through the DOI as usual, never through the pasted link.
    net = network(
        resolution=DoiResolution(
            title="AlphaFold", candidates=[PdfCandidate("https://pmc/pdf", "unpaywall")]
        )
    )
    project = make_project(fake_session)

    response = await add(
        client, project, "https://onlinelibrary.wiley.com/doi/full/10.1038/s41586-021-03819-2?af=R"
    )

    assert response.status_code == 201
    assert net.lookups == ["10.1038/s41586-021-03819-2"]
    assert net.downloads == ["https://pmc/pdf"]  # never the pasted link
    [document] = documents_in(fake_session, project)
    assert document.doi == "10.1038/s41586-021-03819-2"


# A slow source (spec 009 follow-up): the whole import gets one deadline,
# which the upload dialog promises ("gives up after about 2 minutes").

ONE_CANDIDATE = DoiResolution(title="T", candidates=[PdfCandidate("https://p/pdf", "crossref")])


@pytest.fixture
def short_deadline(monkeypatch):
    from app.ingestion import importer as importer_module

    monkeypatch.setattr(importer_module, "IMPORT_SECONDS", 0.3)


def assert_timed_out(response, fake_session, project, net):
    assert response.status_code == 504
    body = response.json()
    assert body["error"] == "source_unreachable"
    assert "took too long" in body["message"]
    assert documents_in(fake_session, project) == []
    assert net.enqueued == []


@pytest.mark.parametrize(
    "pasted, slow",
    [
        (DOI, {"lookup_seconds": 5}),
        (DOI, {"download_seconds": 5}),
        ("1706.03762", {"download_seconds": 5}),
    ],
    ids=["doi lookup", "doi download", "arxiv download"],
)
async def test_a_source_that_never_answers_gives_up_and_adds_nothing(
    client, fake_session, network, short_deadline, pasted, slow
):
    net = network(resolution=ONE_CANDIDATE, **slow)
    project = make_project(fake_session)

    started = asyncio.get_running_loop().time()
    response = await add(client, project, pasted)

    assert asyncio.get_running_loop().time() - started < 2
    assert_timed_out(response, fake_session, project, net)


async def test_the_lookup_and_the_download_share_one_deadline(
    client, fake_session, network, short_deadline
):
    # Each step alone fits in the deadline; together they don't.
    net = network(resolution=ONE_CANDIDATE, lookup_seconds=0.2, download_seconds=0.2)
    project = make_project(fake_session)

    response = await add(client, project, DOI)

    assert net.lookups == [DOI] and net.downloads == ["https://p/pdf"]
    assert_timed_out(response, fake_session, project, net)


async def test_a_slow_import_inside_the_deadline_is_added(
    client, fake_session, network, short_deadline
):
    net = network(resolution=ONE_CANDIDATE, lookup_seconds=0.05, download_seconds=0.05)
    project = make_project(fake_session)

    response = await add(client, project, DOI)

    assert response.status_code == 201
    assert len(documents_in(fake_session, project)) == 1
    assert len(net.enqueued) == 1


# Authors and year are stored at import (specs/011-author-year-citations,
# T005): from arXiv for an arXiv import or a preprint, from CrossRef for a
# published version, and never looked up for an uploaded file.

VASWANI = [{"family": "Vaswani", "given": "Ashish"}, {"family": "Shazeer", "given": "Noam"}]
PUBLISHED = [{"family": "van Gool", "given": "Sam"}, {"name": "LMCS Editorial Board"}]
PREPRINT = [{"family": "van Gool", "given": "Sam"}, {"family": "Guatto", "given": "Adrien"}]


def stored(fake_session, project):
    [document] = documents_in(fake_session, project)
    return document


async def test_an_arxiv_import_stores_arxivs_authors_and_year(client, fake_session, network):
    network(
        arxiv_details=ArxivDetails(title="Attention Is All You Need", authors=VASWANI, year=2017)
    )
    project = make_project(fake_session)

    response = await add(client, project, "https://arxiv.org/abs/1706.03762v5")

    assert response.status_code == 201
    assert response.json()["authors"] == [{**a, "name": None} for a in VASWANI]
    assert response.json()["year"] == 2017
    document = stored(fake_session, project)
    assert (document.authors, document.year) == (VASWANI, 2017)


async def test_a_doi_import_stores_the_published_versions_authors_and_year(
    client, fake_session, network
):
    net = network(
        resolution=DoiResolution(
            title="Published title",
            candidates=[PdfCandidate("https://p/pdf", "crossref")],
            authors=PUBLISHED,
            year=2024,
        )
    )
    project = make_project(fake_session)

    response = await add(client, project, DOI)

    assert response.status_code == 201
    assert net.downloads == ["https://p/pdf"]
    assert (stored(fake_session, project).authors, stored(fake_session, project).year) == (
        PUBLISHED,
        2024,
    )


async def test_a_preprint_import_stores_the_preprints_authors_and_year(
    client, fake_session, network
):
    net = network(
        resolution=DoiResolution(
            title="Published title", preprint_arxiv_id="2302.04668", authors=PUBLISHED, year=2024
        ),
        arxiv_details=ArxivDetails(title="Preprint title", authors=PREPRINT, year=2023),
    )
    project = make_project(fake_session)

    response = await add(client, project, DOI)

    assert response.status_code == 201
    assert net.downloads == ["arxiv:2302.04668"]
    document = stored(fake_session, project)
    # Like its title (spec 009, FR-007): the version the researcher has.
    assert (document.title, document.authors, document.year) == (
        "Preprint title",
        PREPRINT,
        2023,
    )


async def test_a_preprint_falls_back_on_the_published_details_when_arxiv_wont_say(
    client, fake_session, network
):
    network(
        resolution=DoiResolution(
            title="Published title", preprint_arxiv_id="2302.04668", authors=PUBLISHED, year=2024
        ),
        arxiv_details=ArxivDetails(),  # arXiv throttling: nothing known
    )
    project = make_project(fake_session)

    response = await add(client, project, DOI)

    assert response.status_code == 201
    document = stored(fake_session, project)
    assert (document.title, document.authors, document.year) == ("Published title", PUBLISHED, 2024)


@pytest.mark.parametrize(
    "pasted, setup",
    [
        ("1706.03762", {"arxiv_details": ArxivDetails()}),
        (
            DOI,
            {
                "resolution": DoiResolution(
                    title="T", candidates=[PdfCandidate("https://p/pdf", "crossref")]
                )
            },
        ),
    ],
    ids=["arxiv", "doi"],
)
async def test_missing_details_never_fail_an_import(client, fake_session, network, pasted, setup):
    network(**setup)
    project = make_project(fake_session)

    response = await add(client, project, pasted)

    assert response.status_code == 201
    # Unknown, so an author-year switch can look the paper up later (T007).
    assert (response.json()["authors"], response.json()["year"]) == (None, None)
    document = stored(fake_session, project)
    assert (document.authors, document.year) == (None, None)


async def test_an_uploaded_file_stores_no_details_and_looks_nothing_up(
    client, fake_session, network
):
    net = network()
    project = make_project(fake_session)

    response = await client.post(
        f"/api/projects/{project.id}/documents",
        files={"file": ("attention.pdf", io.BytesIO(PDF), "application/pdf")},
    )

    assert response.status_code == 201
    assert (net.lookups, net.downloads) == ([], [])
    document = stored(fake_session, project)
    assert (document.authors, document.year) == (None, None)
