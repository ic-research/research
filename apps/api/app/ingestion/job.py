"""arq background job: parse -> chunk -> embed -> store, then update
document.ingestion_status (FR-002, FR-003; keeps the upload request non-blocking
per platform research.md §7)."""
import logging
import uuid
from collections.abc import AsyncGenerator
from pathlib import Path

from arq.connections import RedisSettings
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.qdrant import delete_document_points
from app.db.session import _session_factory
from app.db.redis import get_redis_settings
from app.ingestion.chunk import Chunk, chunk_markdown
from app.ingestion.embed import embed_and_store_chunks
from app.ingestion.parse import ParseError, parse_document
from app.models.chunk_ref import ChunkRef
from app.models.document import Document, IngestionStatus
from app.models.embedding_index import EmbeddingIndex
from app.providers.runtime import refresh_provider_runtime
from app.search.indexes import live_indexes, record_document, target

logger = logging.getLogger("ic_research.ingestion")

_DOCUMENTS_DIR = Path("data/documents")


async def get_session_for_job() -> AsyncGenerator[AsyncSession, None]:
    async with _session_factory() as session:
        yield session


async def _document_exists(session: AsyncSession, document_id: uuid.UUID) -> bool:
    """Whether the paper is still there, read fresh from the database (a
    deleted row isn't returned, even though this session may still hold the
    object). Filtered in Python like app/api/lookups.py: the test session
    ignores SQL WHERE."""
    documents = (await session.execute(select(Document))).scalars().all()
    return any(document.id == document_id for document in documents)


def _discard_outputs(
    document_id: uuid.UUID, points_written: bool, markdown_path: Path | None
) -> None:
    """Remove what this job wrote outside Postgres for a paper that's gone or
    failed: its vectors (or search would keep finding its passages) and its
    normalized markdown file."""
    if points_written:
        delete_document_points(document_id)
    if markdown_path is not None:
        markdown_path.unlink(missing_ok=True)


def _count_document(index: EmbeddingIndex) -> None:
    index.documents_total += 1
    index.documents_done += 1


async def run_ingestion(ctx: dict, document_id: str, file_bytes: bytes, filename: str) -> None:
    async for session in get_session_for_job():
        await refresh_provider_runtime(session)
        document = await session.get(Document, uuid.UUID(document_id))
        if document is None:
            logger.warning("Ingestion job fired for missing document %s", document_id)
            return
        doc_id = document.id
        points_written = False
        markdown_path: Path | None = None

        try:
            # The active index, and any being built (specs/013-bedrock-models).
            indexes = await live_indexes(session)
            markdown, _page_count = parse_document(file_bytes, filename)
            chunks: list[Chunk] = chunk_markdown(markdown)
            chunk_ids, written = await embed_and_store_chunks(
                doc_id,
                chunks,
                targets=[target(index) for index in indexes],
            )
            points_written = bool(chunk_ids)

            # Embedding takes seconds; the paper may have been deleted
            # meanwhile. The delete already ran, so these vectors are ours to
            # remove, and nothing else should be written for it.
            if not await _document_exists(session, doc_id):
                _discard_outputs(doc_id, points_written, None)
                logger.info(
                    "Document %s was deleted during ingestion; discarded its vectors", doc_id
                )
                return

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

            by_id = {index.id: index for index in indexes}
            for index_target in written:
                await record_document(session, index_target.index_id, doc_id)
                _count_document(by_id[index_target.index_id])

            _DOCUMENTS_DIR.mkdir(parents=True, exist_ok=True)
            markdown_path = _DOCUMENTS_DIR / f"{doc_id}.md"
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
            # A failed paper keeps no vectors: search would otherwise find
            # passages of a paper that never became ready.
            _discard_outputs(doc_id, points_written, markdown_path)
            points_written, markdown_path = False, None

        try:
            await session.commit()
        except Exception:
            # Deleted between the check above and this commit: the delete's
            # own vector cleanup may have run before our upsert, so clean up.
            await session.rollback()
            if await _document_exists(session, doc_id):
                raise
            _discard_outputs(doc_id, points_written, markdown_path)
            logger.info("Document %s was deleted during ingestion; discarded its outputs", doc_id)


class WorkerSettings:
    from app.imports.job import resume_imports, run_import
    from app.ingestion.rebuild import rebuild_embedding_index

    functions = [run_ingestion, rebuild_embedding_index, run_import]
    # Imports still running when the worker stopped are queued again
    # (specs/015-reference-manager-import, FR-009).
    on_startup = resume_imports
    redis_settings: RedisSettings = get_redis_settings()
