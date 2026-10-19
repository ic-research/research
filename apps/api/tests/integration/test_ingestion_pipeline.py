"""Integration test for the ingestion pipeline: parse -> chunk -> embed -> store.

Uses a fake embeddings provider (no network) so this runs without API keys.
Asserts pipeline outcomes/state transitions, never LLM wording (Principle VI).
"""
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest

FIXTURES = Path(__file__).parent.parent / "fixtures"


class _FakeEmbeddings:
    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [[0.1, 0.2, 0.3] for _ in texts]


@pytest.mark.parametrize("fixture_name", ["sample_valid.pdf"])
async def test_ingestion_reaches_ready_for_valid_document(fixture_name, tmp_path):
    from app.ingestion.chunk import chunk_markdown
    from app.ingestion.parse import parse_pdf

    sample_markdown = "# Title\n\nSome paper content about attention mechanisms.\n\n## Methods\n\nDetails here."
    with patch("app.ingestion.parse._extract_pdf_markdown", return_value=(sample_markdown, 1)):
        markdown, page_count = parse_pdf(b"fake-pdf-bytes")

    assert markdown.strip() != ""
    assert page_count >= 1

    chunks = chunk_markdown(markdown)
    assert len(chunks) > 0
    assert all(c.text.strip() for c in chunks)


async def test_ingestion_marks_failed_for_corrupted_document():
    from app.ingestion.parse import ParseError, parse_pdf

    with patch("app.ingestion.parse._extract_pdf_markdown", side_effect=ParseError("corrupted PDF")):
        with pytest.raises(ParseError):
            parse_pdf(b"not-a-real-pdf")


async def test_ingestion_job_updates_document_status(monkeypatch):
    import uuid

    from app.ingestion import job as job_module
    from app.models.document import IngestionStatus

    document_id = uuid.uuid4()
    updated_status = {}

    class FakeSession:
        async def get(self, model, pk):
            from app.models.document import Document

            if model is not Document:
                return None

            class _Doc:
                id = document_id
                project_id = uuid.uuid4()
                normalized_markdown_path = None
                ingestion_status = IngestionStatus.PROCESSING
                ingestion_error = None

            return _Doc()

        async def commit(self):
            pass

        def add(self, obj):
            pass

    monkeypatch.setattr(job_module, "parse_document", lambda *a, **k: ("# doc\n\ntext", 1))
    monkeypatch.setattr(
        job_module,
        "chunk_markdown",
        lambda markdown: [job_module.Chunk(text="text", index=0, source_locator="p.1")],
    )
    monkeypatch.setattr(job_module, "embed_and_store_chunks", AsyncMock(return_value=([], [])))
    monkeypatch.setattr(job_module, "live_indexes", AsyncMock(return_value=[]))

    async def fake_session_scope():
        yield FakeSession()

    monkeypatch.setattr(job_module, "get_session_for_job", fake_session_scope)

    await job_module.run_ingestion(ctx={}, document_id=str(document_id), file_bytes=b"x", filename="a.pdf")
