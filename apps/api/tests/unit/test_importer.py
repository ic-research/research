"""Tests for app.ingestion.importer's two import steps
(specs/009-arxiv-doi-import, T009): trying candidate PDFs in order,
falling back on an arXiv preprint, and mapping the outcome to the error
contract in plan.md. The lookup and download functions are replaced with
fakes, so each case states exactly what every source answered."""

from types import SimpleNamespace

import pytest

from app.ingestion import importer
from app.ingestion.arxiv import ArxivDetails, ArxivError
from app.ingestion.doi import DoiLookupUnreachable, DoiNotFound, DoiResolution, PdfCandidate
from app.ingestion.importer import (
    PREPRINT_NOTE,
    ImportFailed,
    ImportReference,
    download_import,
    import_paper,
    resolve_import,
)
from app.ingestion.pdf_fetch import PdfFetchError

DOI = "10.1038/s41586-021-03819-2"
PDF_A = b"%PDF-1.7 published"
PDF_ARXIV = b"%PDF-1.5 preprint"


class Sources:
    """Fake lookup + downloads. `pdfs` maps a URL to bytes or to a
    PdfFetchError kind; `arxiv` is (bytes, title) or an ArxivError."""

    def __init__(self, monkeypatch, resolution=None, pdfs=None, arxiv=None, email=None):
        self.resolution = resolution if resolution is not None else DoiResolution()
        self.pdfs = pdfs or {}
        self.arxiv = arxiv
        self.fetched: list[str] = []
        self.arxiv_fetched: list[str] = []
        monkeypatch.setattr(importer, "resolve_doi", self.resolve_doi)
        monkeypatch.setattr(importer, "fetch_pdf", self.fetch_pdf)
        monkeypatch.setattr(importer, "fetch_arxiv_pdf", self.fetch_arxiv_pdf)
        monkeypatch.setattr(
            importer, "get_settings", lambda: SimpleNamespace(unpaywall_email=email)
        )

    async def resolve_doi(self, doi):
        if isinstance(self.resolution, Exception):
            raise self.resolution
        return self.resolution

    async def fetch_pdf(self, url):
        self.fetched.append(url)
        answer = self.pdfs[url]
        if isinstance(answer, str):
            raise PdfFetchError(answer, f"fake {answer}")
        return answer

    async def fetch_arxiv_pdf(self, arxiv_id):
        self.arxiv_fetched.append(arxiv_id)
        if self.arxiv is None:
            raise AssertionError("arXiv should not have been contacted")
        if isinstance(self.arxiv, Exception):
            raise self.arxiv
        data, title = self.arxiv
        return data, ArxivDetails(title=title)


def doi_with(*candidates, title="AlphaFold", preprint=None):
    return DoiResolution(title=title, candidates=list(candidates), preprint_arxiv_id=preprint)


async def expect_failure(reference, error):
    with pytest.raises(ImportFailed) as failed:
        await import_paper(reference)
    assert failed.value.error == error
    return failed.value


# --- arXiv references -------------------------------------------------------


async def test_an_arxiv_reference_needs_no_lookup(monkeypatch):
    sources = Sources(
        monkeypatch, resolution=AssertionError("no lookup"), arxiv=(PDF_ARXIV, "Attention")
    )
    paper = await import_paper(ImportReference(arxiv_id="1706.03762"))
    assert (paper.data, paper.title, paper.filename) == (PDF_ARXIV, "Attention", "1706.03762.pdf")
    assert (paper.arxiv_id, paper.doi, paper.note) == ("1706.03762", None, None)
    assert sources.arxiv_fetched == ["1706.03762"]


async def test_arxivs_own_doi_is_fetched_from_arxiv_and_keeps_the_doi(monkeypatch):
    Sources(monkeypatch, arxiv=(PDF_ARXIV, "Attention"))
    paper = await import_paper(
        ImportReference(arxiv_id="hep-th/9901001", doi="10.48550/arxiv.hep-th/9901001")
    )
    assert paper.filename == "hep-th_9901001.pdf"
    assert paper.doi == "10.48550/arxiv.hep-th/9901001"


@pytest.mark.parametrize(
    "error, expected, status",
    [
        (ArxivError("file_too_large", "Document exceeds the 20MB limit."), "file_too_large", 422),
        (
            ArxivError("download_failed", "Could not download that paper from arXiv."),
            "download_failed",
            502,
        ),
    ],
)
async def test_arxiv_failures_keep_their_messages(monkeypatch, error, expected, status):
    Sources(monkeypatch, arxiv=error)
    failure = await expect_failure(ImportReference(arxiv_id="1706.03762"), expected)
    assert failure.status_code == status
    assert failure.message == error.message


# --- DOI references ---------------------------------------------------------


async def test_resolving_downloads_nothing(monkeypatch):
    # The duplicate check (T011) runs between the two steps.
    sources = Sources(
        monkeypatch,
        resolution=doi_with(PdfCandidate("https://a/pdf", "crossref"), preprint="2302.04668"),
    )
    plan = await resolve_import(ImportReference(doi=DOI))
    assert (plan.source, plan.arxiv_id, plan.doi) == ("doi", "2302.04668", DOI)
    assert sources.fetched == [] and sources.arxiv_fetched == []


async def test_candidates_are_tried_in_order_until_one_is_a_pdf(monkeypatch):
    sources = Sources(
        monkeypatch,
        resolution=doi_with(
            PdfCandidate("https://publisher/pdf", "crossref"),
            PdfCandidate("https://pmc/pdf", "unpaywall"),
            PdfCandidate("https://third/pdf", "unpaywall"),
        ),
        pdfs={"https://publisher/pdf": "not_pdf", "https://pmc/pdf": PDF_A},
    )
    paper = await import_paper(ImportReference(doi=DOI))
    assert sources.fetched == ["https://publisher/pdf", "https://pmc/pdf"]  # stops at the first PDF
    assert (paper.data, paper.title, paper.note) == (PDF_A, "AlphaFold", None)
    assert paper.filename == "10.1038_s41586-021-03819-2.pdf"


async def test_a_submitted_version_is_added_with_the_preprint_note(monkeypatch):
    Sources(
        monkeypatch,
        resolution=doi_with(PdfCandidate("https://repo/pdf", "unpaywall", preprint=True)),
        pdfs={"https://repo/pdf": PDF_A},
    )
    paper = await import_paper(ImportReference(doi=DOI))
    assert paper.note == PREPRINT_NOTE


async def test_publisher_login_page_then_arxiv_preprint(monkeypatch):
    sources = Sources(
        monkeypatch,
        resolution=doi_with(
            PdfCandidate("https://publisher/pdf", "crossref"), preprint="2302.04668v2"
        ),
        pdfs={"https://publisher/pdf": "not_pdf"},
        arxiv=(PDF_ARXIV, "Preprint title"),
    )
    paper = await import_paper(ImportReference(doi=DOI))
    assert sources.arxiv_fetched == ["2302.04668v2"]
    assert (paper.data, paper.title, paper.note) == (PDF_ARXIV, "Preprint title", PREPRINT_NOTE)
    assert (paper.arxiv_id, paper.doi) == ("2302.04668v2", DOI)


async def test_a_doi_with_only_a_preprint_and_no_title_still_gets_the_note(monkeypatch):
    # Regression: this once looked like a plain arXiv import.
    Sources(
        monkeypatch,
        resolution=doi_with(title=None, preprint="2302.04668"),
        arxiv=(PDF_ARXIV, "Preprint"),
    )
    paper = await import_paper(ImportReference(doi=DOI))
    assert paper.note == PREPRINT_NOTE
    assert paper.doi == DOI


async def test_the_preprint_is_not_fetched_when_a_published_copy_works(monkeypatch):
    sources = Sources(
        monkeypatch,
        resolution=doi_with(PdfCandidate("https://pmc/pdf", "unpaywall"), preprint="2302.04668"),
        pdfs={"https://pmc/pdf": PDF_A},
    )
    paper = await import_paper(ImportReference(doi=DOI))
    assert sources.arxiv_fetched == []
    assert paper.arxiv_id == "2302.04668"  # still known by it, for duplicates (T011)


async def test_nothing_listed_is_no_copy_without_downloading(monkeypatch):
    sources = Sources(monkeypatch, resolution=doi_with())
    await expect_failure(ImportReference(doi=DOI), "no_open_access")
    assert sources.fetched == []


@pytest.mark.parametrize(
    "answers, expected",
    [
        (["not_pdf", "not_pdf"], "no_open_access"),  # both answered: paywall / login page
        (["unreachable", "not_pdf"], "no_open_access"),  # one answered
        (["refused", "unreachable"], "no_open_access"),  # a refused address is an answer
        (["unreachable", "unreachable"], "source_unreachable"),  # nothing answered
        (["too_large", "not_pdf"], "file_too_large"),  # the actionable reason wins
    ],
)
async def test_the_outcome_when_no_candidate_is_a_pdf(monkeypatch, answers, expected):
    urls = ["https://one/pdf", "https://two/pdf"]
    Sources(
        monkeypatch,
        resolution=doi_with(*(PdfCandidate(u, "crossref") for u in urls)),
        pdfs=dict(zip(urls, answers, strict=True)),
    )
    failure = await expect_failure(ImportReference(doi=DOI), expected)
    assert failure.status_code == (502 if expected == "source_unreachable" else 422)


async def test_an_unreachable_preprint_after_unreachable_candidates_is_unreachable(monkeypatch):
    Sources(
        monkeypatch,
        resolution=doi_with(PdfCandidate("https://one/pdf", "crossref"), preprint="2302.04668"),
        pdfs={"https://one/pdf": "unreachable"},
        arxiv=ArxivError(
            "download_failed", "Could not download that paper from arXiv.", answered=False
        ),
    )
    await expect_failure(ImportReference(doi=DOI), "source_unreachable")


async def test_the_no_copy_message_suggests_unpaywall_only_when_it_is_off(monkeypatch):
    Sources(monkeypatch, resolution=doi_with())
    off = await expect_failure(ImportReference(doi=DOI), "no_open_access")
    assert "UNPAYWALL_EMAIL" in off.message
    assert "Download the PDF from the publisher" in off.message

    Sources(monkeypatch, resolution=doi_with(), email="owner@lab.example")
    on = await expect_failure(ImportReference(doi=DOI), "no_open_access")
    assert "UNPAYWALL_EMAIL" not in on.message


async def test_the_too_large_failure_carries_the_limit(monkeypatch):
    Sources(
        monkeypatch,
        resolution=doi_with(PdfCandidate("https://one/pdf", "crossref")),
        pdfs={"https://one/pdf": "too_large"},
    )
    failure = await expect_failure(ImportReference(doi=DOI), "file_too_large")
    assert failure.extra == {"limit": "20MB"}


@pytest.mark.parametrize(
    "lookup_error, expected, status",
    [
        (DoiNotFound(DOI), "doi_not_found", 422),
        (DoiLookupUnreachable(DOI), "source_unreachable", 502),
    ],
)
async def test_lookup_failures(monkeypatch, lookup_error, expected, status):
    sources = Sources(monkeypatch, resolution=lookup_error)
    failure = await expect_failure(ImportReference(doi=DOI), expected)
    assert failure.status_code == status
    assert sources.fetched == []


async def test_download_import_can_run_on_a_plan_from_resolve_import(monkeypatch):
    Sources(
        monkeypatch,
        resolution=doi_with(PdfCandidate("https://pmc/pdf", "unpaywall")),
        pdfs={"https://pmc/pdf": PDF_A},
    )
    plan = await resolve_import(ImportReference(doi=DOI))
    assert (await download_import(plan)).data == PDF_A


def test_unsafe_characters_never_reach_the_filename():
    assert importer._doi_filename("10.1002/(sici)1097<521::aid>3.0.co;2-f") == (
        "10.1002_sici_1097_521_aid_3.0.co_2-f.pdf"
    )
    assert len(importer._doi_filename("10.1234/" + "x" * 500)) <= 124


# Found live in T016: arXiv's title lookup fails while it throttles.


async def test_an_arxiv_import_without_a_title_is_named_after_its_id(monkeypatch):
    Sources(monkeypatch, arxiv=(PDF_ARXIV, None))
    paper = await import_paper(ImportReference(arxiv_id="hep-th/9901001"))
    assert paper.title == "hep-th_9901001"


async def test_a_preprint_without_an_arxiv_title_takes_the_published_title(monkeypatch):
    Sources(
        monkeypatch,
        resolution=doi_with(title="Search for new physics", preprint="2407.05117"),
        arxiv=(PDF_ARXIV, None),
    )
    paper = await import_paper(ImportReference(doi=DOI))
    assert paper.title == "Search for new physics"
    assert paper.note == PREPRINT_NOTE


async def test_a_preprint_with_no_title_anywhere_is_named_after_the_doi(monkeypatch):
    Sources(
        monkeypatch, resolution=doi_with(title=None, preprint="2407.05117"), arxiv=(PDF_ARXIV, None)
    )
    paper = await import_paper(ImportReference(doi=DOI))
    assert paper.title == DOI
