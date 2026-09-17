"""arq background job: parse -> chunk -> embed -> store, then update
document.ingestion_status (FR-002, FR-003; keeps the upload request non-blocking
per platform research.md §7)."""
import logging
import uuid
from collections.abc import AsyncGenerator
from pathlib import Path

from arq.connections import RedisSettings
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import _session_factory
from app.db.redis import get_redis_settings
from app.ingestion.chunk import Chunk, chunk_markdown
from app.ingestion.embed import embed_and_store_chunks
from app.ingestion.parse import ParseError, parse_document
from app.models.chunk_ref import ChunkRef
from app.models.document import Document, IngestionStatus
from app.providers.runtime import refresh_provider_runtime

logger = logging.getLogger("efficio_research.ingestion")

_DOCUMENTS_DIR = Path("data/documents")


async def get_session_for_job() -> AsyncGenerator[AsyncSession, None]:
    async with _session_factory() as session:
        yield session


async def run_ingestion(ctx: dict, document_id: str, file_bytes: bytes, filename: str) -> None:
    async for session in get_session_for_job():
        await refresh_provider_runtime(session)
        document = await session.get(Document, uuid.UUID(document_id))
        if document is None:
            logger.warning("Ingestion job fired for missing document %s", document_id)
            return

        try:
            markdown, _page_count = parse_document(file_bytes, filename)
            chunks: list[Chunk] = chunk_markdown(markdown)
            chunk_ids = await embed_and_store_chunks(document.id, chunks, project_id=document.project_id)

            for chunk_id, chunk in zip(chunk_ids, chunks):
                session.add(
                    ChunkRef(
                        id=chunk_id,
                        document_id=document.id,
                        chunk_index=chunk.index,
                        text=chunk.text,
                        source_locator=chunk.source_locator,
                    )
                )

            _DOCUMENTS_DIR.mkdir(parents=True, exist_ok=True)
            markdown_path = _DOCUMENTS_DIR / f"{document.id}.md"
            markdown_path.write_text(markdown)

            document.normalized_markdown_path = str(markdown_path)
            document.ingestion_status = IngestionStatus.READY
        except ParseError as exc:
            document.ingestion_status = IngestionStatus.FAILED
            document.ingestion_error = str(exc)
        except Exception as exc:  # noqa: BLE001 - any other failure still resolves the job
            logger.exception("Ingestion failed for document %s", document_id)
            document.ingestion_status = IngestionStatus.FAILED
            document.ingestion_error = "Ingestion failed due to an unexpected error."

        await session.commit()


class WorkerSettings:
    functions = [run_ingestion]
    redis_settings: RedisSettings = get_redis_settings()
