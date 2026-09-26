"""Contract tests for importing a paper by arXiv reference or DOI through
POST /api/projects/{id}/documents (specs/009-arxiv-doi-import). T011: the
duplicate check. Lookups and downloads are faked at the importer's seams
and counted, so "stops before downloading" is asserted, not assumed."""

import io

import pytest

from app.ingestion.doi import DoiResolution, PdfCandidate
from app.models.document import Document
from tests.factories import make_document, make_project

PDF = b"%PDF-1.7 fixture"
DOI = "10.46298/lmcs-20(1:8)2024"


class Network:
    def __init__(self, monkeypatch, tmp_path, resolution=None):
        from app.api import documents as documents_module
        from app.ingestion import importer as importer_module

        self.resolution = resolution or DoiResolution(title="Published title")
        self.lookups: list[str] = []
        self.downloads: list[str] = []
        self.enqueued: list[str] = []

        async def resolve_doi(doi):
            self.lookups.append(doi)
            return self.resolution

        async def fetch_pdf(url):
            self.downloads.append(url)
            return PDF

        async def fetch_arxiv_pdf(arxiv_id):
            self.downloads.append(f"arxiv:{arxiv_id}")
            return PDF, f"arXiv paper {arxiv_id}"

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
    return [
        o
        for o in fake_session._objects.values()
        if isinstance(o, Document) and o.project_id == project.id
    ]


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


async def test_the_same_paper_in_another_project_is_imported(client, fake_session, network):
    network()
    first_project = make_project(fake_session)
    other_project = make_project(fake_session)
    make_document(fake_session, project=first_project, arxiv_id="1706.03762")

    response = await add(client, other_project, "1706.03762")

    assert response.status_code == 201


async def test_uploaded_files_are_never_duplicates(client, fake_session, network):
    network()
    project = make_project(fake_session)
    for _ in range(2):
        files = {"file": ("1706.03762.pdf", io.BytesIO(PDF), "application/pdf")}
        response = await client.post(f"/api/projects/{project.id}/documents", files=files)
        assert response.status_code == 201
    assert all(d.arxiv_id is None and d.doi is None for d in documents_in(fake_session, project))

    # ...and an uploaded file doesn't block an import of the same paper.
    assert (await add(client, project, "1706.03762")).status_code == 201
