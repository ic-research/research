"""Contract tests for paper endpoints after they live under a project."""
import io
import uuid

from app.ingestion.arxiv import ArxivDetails
from tests.factories import make_document, make_project, project_id_of


async def test_upload_valid_document_returns_processing(client, fake_session, monkeypatch):
    from app.api import documents as documents_module

    async def fake_enqueue(*args, **kwargs):
        return None

    monkeypatch.setattr(documents_module, "enqueue_ingestion_job", fake_enqueue)
    project = make_project(fake_session)

    files = {"file": ("sample.pdf", io.BytesIO(b"%PDF-1.4 minimal fixture"), "application/pdf")}
    response = await client.post(f"/api/projects/{project.id}/documents", files=files)

    assert response.status_code == 201
    body = response.json()
    assert body["ingestion_status"] == "processing"
    assert body["project_ids"] == [str(project.id)]
    assert "id" in body


async def test_upload_oversized_file_is_rejected(client, fake_session):
    from app.config import get_settings

    project = make_project(fake_session)
    oversized = b"0" * (get_settings().max_document_size_bytes + 1)
    files = {"file": ("huge.pdf", io.BytesIO(oversized), "application/pdf")}

    response = await client.post(f"/api/projects/{project.id}/documents", files=files)

    assert response.status_code == 422
    body = response.json()
    assert body["error"] == "file_too_large"


async def test_upload_rejects_missing_file_and_url(client, fake_session):
    project = make_project(fake_session)
    response = await client.post(f"/api/projects/{project.id}/documents", data={"url": ""})

    assert response.status_code == 422
    assert response.json()["error"] == "invalid_upload"


async def test_upload_from_arxiv_url_returns_processing(client, fake_session, monkeypatch):
    from app.api import documents as documents_module
    from app.ingestion import importer as importer_module

    async def fake_enqueue(*args, **kwargs):
        return None

    async def fake_fetch(arxiv_id: str):
        assert arxiv_id == "1706.03762"
        return b"%PDF-1.4 attention", ArxivDetails(title="Attention Is All You Need")

    monkeypatch.setattr(documents_module, "enqueue_ingestion_job", fake_enqueue)
    monkeypatch.setattr(importer_module, "fetch_arxiv_pdf", fake_fetch)
    project = make_project(fake_session)

    response = await client.post(
        f"/api/projects/{project.id}/documents",
        data={"url": "https://arxiv.org/abs/1706.03762"},
    )

    assert response.status_code == 201
    body = response.json()
    assert body["ingestion_status"] == "processing"
    assert body["title"] == "Attention Is All You Need"


async def test_upload_from_unsupported_url_is_rejected(client, fake_session):
    project = make_project(fake_session)
    response = await client.post(
        f"/api/projects/{project.id}/documents",
        data={"url": "https://example.com/paper.pdf"},
    )

    assert response.status_code == 422
    assert response.json()["error"] == "unsupported_url"


async def test_upload_from_arxiv_download_failure_is_rejected(client, fake_session, monkeypatch):
    from app.ingestion import importer as importer_module
    from app.ingestion.arxiv import ArxivError

    async def fake_fetch(arxiv_id: str):
        raise ArxivError("download_failed", "Could not download that paper from arXiv.")

    monkeypatch.setattr(importer_module, "fetch_arxiv_pdf", fake_fetch)
    project = make_project(fake_session)

    response = await client.post(f"/api/projects/{project.id}/documents", data={"url": "1706.03762"})

    assert response.status_code == 502
    assert response.json()["error"] == "download_failed"


async def test_get_document_detail_returns_ready_document(client, fake_session):
    document = make_document(
        fake_session,
        title="Attention Is All You Need",
        source_filename="attention.pdf",
        page_count=15,
        normalized_markdown_path="data/documents/x.md",
    )

    response = await client.get(f"/api/documents/{document.id}")

    assert response.status_code == 200
    body = response.json()
    assert body["ingestion_status"] == "ready"
    assert body["page_count"] == 15
    assert body["project_ids"] == [str(project_id_of(fake_session, document))]


async def test_get_document_file_available_while_processing(client, fake_session, tmp_path, monkeypatch):
    from app.api import documents as documents_module
    from app.models.document import IngestionStatus

    monkeypatch.setattr(documents_module, "_ORIGINALS_DIR", tmp_path)
    document = make_document(
        fake_session,
        title="Processing paper",
        ingestion_status=IngestionStatus.PROCESSING,
        source_filename="paper.pdf",
    )
    path = documents_module.original_file_path(document.id, document.source_filename)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"%PDF-1.4")

    response = await client.get(f"/api/documents/{document.id}/file")
    assert response.status_code == 200


async def test_get_document_detail_includes_file_url(client, fake_session):
    document = make_document(fake_session, normalized_markdown_path="data/documents/x.md")

    response = await client.get(f"/api/documents/{document.id}")
    body = response.json()
    assert body["normalized_content_url"] == f"/api/documents/{document.id}/file"


async def test_get_unknown_document_returns_404(client):
    response = await client.get(f"/api/documents/{uuid.uuid4()}")
    assert response.status_code == 404


async def test_rename_document_updates_title(client, fake_session):
    document = make_document(
        fake_session,
        title="Attention Is All You Need",
        source_filename="attention.pdf",
    )

    response = await client.patch(
        f"/api/documents/{document.id}",
        json={"title": "  Transformer paper  "},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["title"] == "Transformer paper"
    assert body["id"] == str(document.id)
    assert document.title == "Transformer paper"
    assert document.source_filename == "attention.pdf"


async def test_rename_rejects_empty_title(client, fake_session):
    document = make_document(fake_session, title="Attention Is All You Need")

    response = await client.patch(f"/api/documents/{document.id}", json={"title": "   "})

    assert response.status_code == 422
    assert response.json()["error"] == "invalid_title"
    assert document.title == "Attention Is All You Need"


async def test_delete_document_keeps_project_notes_chat_and_article(client, fake_session, monkeypatch):
    from app.api import documents as documents_module
    from app.models.article import Article
    from app.models.chat_turn import ChatTurn
    from app.models.chunk_ref import ChunkRef
    from app.models.note import Note
    from app.models.pdf_highlight import PdfHighlight

    document = make_document(fake_session)
    note = Note(project_id=project_id_of(fake_session, document), content="A note.")
    fake_session.add(note)
    fake_session.add(Article(project_id=project_id_of(fake_session, document), title="Draft", content="Body."))
    fake_session.add(ChatTurn(project_id=project_id_of(fake_session, document), focused_document_id=document.id, question="What is attention?"))
    fake_session.add(
        ChunkRef(
            document_id=document.id,
            chunk_index=0,
            text="Attention is all you need.",
            source_locator="p.1",
        )
    )
    fake_session.add(
        PdfHighlight(
            document_id=document.id,
            page_number=1,
            boxes=[{"top": 0.1, "left": 0.1, "width": 0.2, "height": 0.02}],
            color="teal",
            thickness=2,
        )
    )

    deleted_vectors = {}
    monkeypatch.setattr(
        documents_module,
        "delete_document_points",
        lambda document_id: deleted_vectors.update(id=document_id),
    )

    response = await client.delete(f"/api/documents/{document.id}")

    assert response.status_code == 204
    assert deleted_vectors["id"] == document.id
    assert await fake_session.get(type(document), document.id) is None
    remaining = list(fake_session._objects.values())
    assert any(isinstance(obj, Note) for obj in remaining)
    assert any(isinstance(obj, Article) for obj in remaining)
    assert any(isinstance(obj, ChatTurn) for obj in remaining)
    assert not any(isinstance(obj, ChunkRef) for obj in remaining)
    assert not any(isinstance(obj, PdfHighlight) for obj in remaining)


async def test_delete_unknown_document_returns_404(client):
    response = await client.delete(f"/api/documents/{uuid.uuid4()}")
    assert response.status_code == 404
