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


async def test_get_document_detail_returns_409_when_not_ready(client, fake_session):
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

    assert response.status_code == 409
    body = response.json()
    assert body["error"] == "not_ready"
    assert body["ingestion_status"] == "processing"


async def test_get_document_detail_returns_404_for_unknown_id(client):
    import uuid

    response = await client.get(f"/api/documents/{uuid.uuid4()}")

    assert response.status_code == 404
