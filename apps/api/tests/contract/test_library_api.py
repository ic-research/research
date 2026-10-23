"""The library outside projects: listing, adding, duplicates and retry
(specs/014-paper-library, User Story 1, T005). The network and the job
queue are fakes."""

import io
import uuid
from datetime import UTC, datetime, timedelta

import pytest

from app.ingestion.pdf_fetch import PdfFetchError
from app.models.category import Category, PaperCategory
from app.models.document import Document, IngestionStatus
from app.models.project_paper import ProjectPaper
from tests.contract.test_document_import_api import PDF, Network
from tests.factories import make_document, make_project


@pytest.fixture
def network(monkeypatch, tmp_path):
    return lambda **kwargs: Network(monkeypatch, tmp_path, **kwargs)


def _documents(fake_session):
    return [o for o in fake_session._objects.values() if isinstance(o, Document)]


def _memberships(fake_session):
    return [o for o in fake_session._objects.values() if isinstance(o, ProjectPaper)]


def _library_only(fake_session, **values):
    paper = make_document(fake_session, **values)
    for row in _memberships(fake_session):
        if row.document_id == paper.id:
            fake_session._objects.pop((ProjectPaper, (row.project_id, row.document_id)))
    return paper


def _category(fake_session, name, parent=None):
    category = Category(id=uuid.uuid4(), name=name, parent_id=parent.id if parent else None)
    fake_session.add(category)
    return category


def _file(fake_session, paper, category):
    fake_session.add(PaperCategory(document_id=paper.id, category_id=category.id))


# --- GET /library ---------------------------------------------------------


async def test_the_library_lists_every_paper_once_newest_first(client, fake_session):
    start = datetime(2026, 10, 1, tzinfo=UTC)
    first, second = make_project(fake_session, title="A"), make_project(fake_session, title="B")
    shared = make_document(fake_session, first, title="Shared", created_at=start)
    fake_session.add(ProjectPaper(project_id=second.id, document_id=shared.id))
    alone = _library_only(fake_session, title="Library only", created_at=start + timedelta(days=2))
    failed = make_document(
        fake_session,
        second,
        title="Broken",
        created_at=start + timedelta(days=1),
        ingestion_status=IngestionStatus.FAILED,
        ingestion_error="Couldn't read the PDF.",
        venue="NeurIPS",
    )

    body = (await client.get("/api/library")).json()

    assert [p["title"] for p in body["papers"]] == ["Library only", "Broken", "Shared"]
    rows = {p["id"]: p for p in body["papers"]}
    assert sorted(rows[str(shared.id)]["project_ids"]) == sorted([str(first.id), str(second.id)])
    assert rows[str(alone.id)]["project_ids"] == []
    assert rows[str(failed.id)]["ingestion_status"] == "failed"
    assert rows[str(failed.id)]["ingestion_error"] == "Couldn't read the PDF."
    assert rows[str(failed.id)]["venue"] == "NeurIPS"


async def test_the_category_tree_comes_with_counts_and_unfiled(client, fake_session):
    quantization = _category(fake_session, "Quantization")
    ternary = _category(fake_session, "ternary", quantization)
    binary = _category(fake_session, "Binary", quantization)
    reading = _category(fake_session, "Reading list")
    a, b, c = (make_document(fake_session, title=t) for t in ("A", "B", "C"))
    _file(fake_session, a, ternary)
    _file(fake_session, a, quantization)  # in the parent too: counted once
    _file(fake_session, b, binary)
    _file(fake_session, a, reading)

    body = (await client.get("/api/library")).json()

    tree = [(c["name"], c["parent_id"], c["paper_count"]) for c in body["categories"]]
    assert tree == [
        ("Quantization", None, 2),
        ("Binary", str(quantization.id), 1),
        ("ternary", str(quantization.id), 1),
        ("Reading list", None, 1),
    ]
    assert body["unfiled"] == 1
    rows = {p["id"]: p for p in body["papers"]}
    assert sorted(rows[str(a.id)]["category_ids"]) == sorted(
        str(x.id) for x in (ternary, quantization, reading)
    )
    assert rows[str(c.id)]["category_ids"] == []


async def test_an_empty_library(client):
    assert (await client.get("/api/library")).json() == {
        "papers": [],
        "categories": [],
        "unfiled": 0,
    }


# --- POST /library/papers -------------------------------------------------


async def test_a_file_goes_into_the_library_in_no_project(client, fake_session, network):
    net = network()
    files = {"file": ("ternary.pdf", io.BytesIO(PDF), "application/pdf")}

    response = await client.post("/api/library/papers", files=files)

    assert response.status_code == 201
    body = response.json()
    assert body["project_ids"] == []
    assert body["ingestion_status"] == "processing"
    assert _memberships(fake_session) == []
    [paper] = _documents(fake_session)
    assert paper.content_sha256 and len(paper.content_sha256) == 64
    assert net.enqueued == ["ternary.pdf"]


async def test_an_arxiv_link_goes_into_the_library(client, fake_session, network):
    network()
    response = await client.post(
        "/api/library/papers", data={"url": "https://arxiv.org/abs/1706.03762"}
    )
    assert response.status_code == 201
    assert response.json()["project_ids"] == []
    assert _documents(fake_session)[0].arxiv_id == "1706.03762"


async def test_a_pdf_link_goes_into_the_library(client, fake_session, network):
    net = network()
    response = await client.post(
        "/api/library/papers", data={"url": "https://example.org/papers/cat-q%20ternary.pdf"}
    )
    assert response.status_code == 201, response.text
    assert net.downloads == ["https://example.org/papers/cat-q%20ternary.pdf"]
    [paper] = _documents(fake_session)
    # The PDF has no title of its own: the link's file name stands in.
    assert paper.title == "cat-q ternary"
    assert paper.source_filename == "cat-q ternary.pdf"
    assert (paper.arxiv_id, paper.doi) == (None, None)


@pytest.mark.parametrize(
    "kind, status, error",
    [
        ("not_pdf", 422, "not_a_pdf"),
        ("too_large", 422, "file_too_large"),
        ("refused", 422, "unsupported_url"),
        ("unreachable", 502, "source_unreachable"),
    ],
)
async def test_a_pdf_link_that_fails_says_why_and_adds_nothing(
    client, fake_session, network, kind, status, error
):
    url = "https://example.org/landing"
    network(pdfs={url: kind})
    response = await client.post("/api/library/papers", data={"url": url})
    assert response.status_code == status
    assert response.json()["error"] == error
    assert _documents(fake_session) == []


async def test_an_http_link_is_not_downloaded(client, fake_session, network):
    net = network()
    response = await client.post("/api/library/papers", data={"url": "http://example.org/a.pdf"})
    assert response.status_code == 422
    assert response.json()["error"] == "unsupported_url"
    assert net.downloads == []


# --- Duplicates across the library -----------------------------------------


@pytest.mark.parametrize(
    "existing, pasted",
    [
        ({"arxiv_id": "1706.03762"}, "https://arxiv.org/abs/1706.03762v7"),
        ({"doi": "10.1038/s41586-021-03819-2"}, "https://doi.org/10.1038/S41586-021-03819-2"),
    ],
)
async def test_a_paper_already_in_the_library_isnt_added_again(
    client, fake_session, network, existing, pasted
):
    net = network()
    paper = make_document(fake_session, title="Already here", **existing)

    response = await client.post("/api/library/papers", data={"url": pasted})

    assert response.status_code == 409
    assert response.json() == {
        "error": "already_in_library",
        "message": "“Already here” is already in your library.",
        "document_id": str(paper.id),
        "title": "Already here",
    }
    assert net.downloads == []
    assert len(_documents(fake_session)) == 1


async def test_an_identical_file_is_already_in_the_library(client, fake_session, network):
    network()
    first = await client.post(
        "/api/library/papers", files={"file": ("one.pdf", io.BytesIO(PDF), "application/pdf")}
    )
    again = await client.post(
        "/api/library/papers", files={"file": ("renamed.pdf", io.BytesIO(PDF), "application/pdf")}
    )
    assert again.status_code == 409
    assert again.json()["document_id"] == first.json()["id"]


async def test_a_pdf_link_to_a_file_already_in_the_library_is_recognised(
    client, fake_session, network
):
    network()
    await client.post(
        "/api/library/papers", files={"file": ("one.pdf", io.BytesIO(PDF), "application/pdf")}
    )
    response = await client.post("/api/library/papers", data={"url": "https://example.org/x.pdf"})
    assert response.status_code == 409
    assert response.json()["error"] == "already_in_library"


async def test_from_a_project_a_library_paper_is_added_to_it(client, fake_session, network):
    network()
    paper = _library_only(fake_session, title="In the library", arxiv_id="1706.03762")
    project = make_project(fake_session)

    response = await client.post(
        f"/api/projects/{project.id}/documents", data={"url": "1706.03762"}
    )

    assert response.status_code == 200
    assert response.json()["id"] == str(paper.id)
    assert response.json()["project_ids"] == [str(project.id)]
    assert len(_documents(fake_session)) == 1


# --- Retry ----------------------------------------------------------------


async def test_a_failed_paper_is_processed_again_from_its_file(
    client, fake_session, network, tmp_path
):
    net = network()
    paper = make_document(
        fake_session,
        source_filename="broken.pdf",
        ingestion_status=IngestionStatus.FAILED,
        ingestion_error="Couldn't read the PDF.",
    )
    stored = tmp_path / str(paper.id) / "original.pdf"
    stored.parent.mkdir(parents=True)
    stored.write_bytes(PDF)

    response = await client.post(f"/api/documents/{paper.id}/retry")

    assert response.status_code == 200
    assert response.json()["ingestion_status"] == "processing"
    assert (paper.ingestion_status, paper.ingestion_error) == (IngestionStatus.PROCESSING, None)
    assert net.enqueued == ["broken.pdf"]


async def test_only_a_failed_paper_with_its_file_can_be_retried(client, fake_session, network):
    network()
    ready = make_document(fake_session)
    response = await client.post(f"/api/documents/{ready.id}/retry")
    assert (response.status_code, response.json()["error"]) == (409, "not_failed")

    lost = make_document(fake_session, ingestion_status=IngestionStatus.FAILED)
    response = await client.post(f"/api/documents/{lost.id}/retry")
    assert (response.status_code, response.json()["error"]) == (409, "file_missing")
    assert lost.ingestion_status == IngestionStatus.FAILED


def test_a_pdf_links_own_title_wins_over_its_file_name():
    import fitz

    from app.ingestion.importer import _name_from_link

    pdf = fitz.open()
    pdf.new_page()
    pdf.set_metadata({"title": "CAT-Q: Cost-efficient Ternary Quantization"})
    data = pdf.tobytes()
    assert _name_from_link("https://example.org/2606.26650.pdf", data) == (
        "CAT-Q: Cost-efficient Ternary Quantization",
        "2606.26650.pdf",
    )
    pdf.set_metadata({"title": "untitled"})
    # No title and no file name in the link.
    assert _name_from_link("https://example.org/", pdf.tobytes()) == ("paper", "paper.pdf")


def test_pdf_fetch_errors_keep_their_kinds():
    # The kinds test_a_pdf_link_that_fails_says_why_and_adds_nothing relies on.
    assert {PdfFetchError(k, "x").kind for k in ("not_pdf", "too_large", "refused", "unreachable")}
