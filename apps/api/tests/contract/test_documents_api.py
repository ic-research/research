"""Contract tests for the /api/documents endpoints (spec FR-001, FR-005; contracts/api.md).

These assert response shape and status codes only — never LLM output — per
constitution Principle VI.
"""
import io

async def test_upload_valid_document_returns_processing(client, monkeypatch):
    from app.api import documents as documents_module

    async def fake_enqueue(*args, **kwargs):
        return None

    monkeypatch.setattr(documents_module, "enqueue_ingestion_job", fake_enqueue)

    files = {"file": ("sample.pdf", io.BytesIO(b"%PDF-1.4 minimal fixture"), "application/pdf")}
    response = await client.post("/api/documents", files=files)

    assert response.status_code == 201
    body = response.json()
    assert body["ingestion_status"] == "processing"
    assert "id" in body


async def test_upload_oversized_file_is_rejected(client):
    from app.config import get_settings

    oversized = b"0" * (get_settings().max_document_size_bytes + 1)
    files = {"file": ("huge.pdf", io.BytesIO(oversized), "application/pdf")}

    response = await client.post("/api/documents", files=files)

    assert response.status_code == 422
    body = response.json()
    assert body["error"] == "file_too_large"


async def test_upload_rejects_missing_file_and_url(client):
    response = await client.post("/api/documents", data={"url": ""})

    assert response.status_code == 422
    assert response.json()["error"] == "invalid_upload"


async def test_upload_from_arxiv_url_returns_processing(client, monkeypatch):
    from app.api import documents as documents_module

    async def fake_enqueue(*args, **kwargs):
        return None

    async def fake_fetch(arxiv_id: str):
        assert arxiv_id == "1706.03762"
        return b"%PDF-1.4 attention", "Attention Is All You Need"

    monkeypatch.setattr(documents_module, "enqueue_ingestion_job", fake_enqueue)
    monkeypatch.setattr(documents_module, "fetch_arxiv_pdf", fake_fetch)

    response = await client.post(
        "/api/documents",
        data={"url": "https://arxiv.org/abs/1706.03762"},
    )

    assert response.status_code == 201
    body = response.json()
    assert body["ingestion_status"] == "processing"
    assert body["title"] == "Attention Is All You Need"


async def test_upload_from_unsupported_url_is_rejected(client):
    response = await client.post(
        "/api/documents",
        data={"url": "https://example.com/paper.pdf"},
    )

    assert response.status_code == 422
    assert response.json()["error"] == "unsupported_url"


async def test_upload_from_arxiv_download_failure_is_rejected(client, monkeypatch):
    from app.api import documents as documents_module
    from app.ingestion.arxiv import ArxivError

    async def fake_fetch(arxiv_id: str):
        raise ArxivError("download_failed", "Could not download that paper from arXiv.")

    monkeypatch.setattr(documents_module, "fetch_arxiv_pdf", fake_fetch)

    response = await client.post("/api/documents", data={"url": "1706.03762"})

    assert response.status_code == 502
    assert response.json()["error"] == "download_failed"


async def test_get_document_detail_returns_ready_document(client, fake_session):
    from app.models.document import Document, IngestionStatus

    document = Document(
        title="Attention Is All You Need",
        source_filename="attention.pdf",
        file_size_bytes=1024,
        page_count=15,
        ingestion_status=IngestionStatus.READY,
        normalized_markdown_path="data/documents/x.md",
    )
    fake_session.add(document)

    response = await client.get(f"/api/documents/{document.id}")

    assert response.status_code == 200
    body = response.json()
    assert body["ingestion_status"] == "ready"
    assert body["page_count"] == 15


async def test_get_document_file_available_while_processing(client, fake_session, tmp_path, monkeypatch):
    from app.api import documents as documents_module
    from app.models.document import Document, IngestionStatus

    monkeypatch.setattr(documents_module, "_ORIGINALS_DIR", tmp_path)
    document = Document(
        title="Incoming",
        source_filename="incoming.pdf",
        file_size_bytes=8,
        page_count=1,
        ingestion_status=IngestionStatus.PROCESSING,
    )
    fake_session.add(document)
    path = documents_module.original_file_path(document.id, document.source_filename)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"%PDF-1.4")

    response = await client.get(f"/api/documents/{document.id}/file")

    assert response.status_code == 200
    assert response.content == b"%PDF-1.4"


async def test_get_document_detail_returns_processing_document(client, fake_session):
    from app.models.document import Document, IngestionStatus

    document = Document(
        title="Still Processing",
        source_filename="wip.pdf",
        file_size_bytes=1024,
        page_count=10,
        ingestion_status=IngestionStatus.PROCESSING,
    )
    fake_session.add(document)

    response = await client.get(f"/api/documents/{document.id}")

    assert response.status_code == 200
    body = response.json()
    assert body["ingestion_status"] == "processing"
    assert body["title"] == "Still Processing"
    assert body["normalized_content_url"] == f"/api/documents/{document.id}/file"


async def test_get_document_detail_returns_404_for_unknown_id(client):
    import uuid

    response = await client.get(f"/api/documents/{uuid.uuid4()}")

    assert response.status_code == 404


def _ready_document(**kwargs):
    from app.models.document import Document, IngestionStatus

    values = dict(
        title="Attention Is All You Need",
        source_filename="attention.pdf",
        file_size_bytes=1024,
        page_count=15,
        ingestion_status=IngestionStatus.READY,
    )
    values.update(kwargs)
    return Document(**values)


async def test_rename_document_updates_title(client, fake_session):
    document = _ready_document()
    fake_session.add(document)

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
    document = _ready_document()
    fake_session.add(document)

    response = await client.patch(f"/api/documents/{document.id}", json={"title": "   "})

    assert response.status_code == 422
    assert response.json()["error"] == "invalid_title"
    assert document.title == "Attention Is All You Need"


async def test_delete_document_removes_paper_and_related_rows(client, fake_session, monkeypatch):
    from app.api import documents as documents_module
    from app.models.article import Article
    from app.models.chat_turn import ChatTurn
    from app.models.chunk_ref import ChunkRef
    from app.models.note import Note
    from app.models.note_proposal import NoteProposal

    document = _ready_document()
    fake_session.add(document)
    fake_session.add(Note(document_id=document.id, content="A note."))
    fake_session.add(
        Article(
            document_id=document.id,
            title="Draft",
            sections=[{"heading": "Overview", "content": "Notes became a draft."}],
        )
    )
    fake_session.add(ChatTurn(document_id=document.id, question="What is attention?"))
    fake_session.add(
        ChunkRef(
            document_id=document.id,
            chunk_index=0,
            text="Attention is all you need.",
            source_locator="p.1",
        )
    )

    note = next(obj for obj in fake_session._objects.values() if isinstance(obj, Note))
    fake_session.add(
        NoteProposal(
            note_id=note.id,
            selected_passage="A note.",
            selection_start=0,
            selection_end=7,
            suggestion="A longer note.",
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
    remaining = [
        obj
        for obj in fake_session._objects.values()
        if getattr(obj, "document_id", None) == document.id
        or getattr(obj, "note_id", None) == note.id
    ]
    assert remaining == []


async def test_delete_unknown_document_returns_404(client):
    import uuid

    response = await client.delete(f"/api/documents/{uuid.uuid4()}")
    assert response.status_code == 404

