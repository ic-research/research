"""arq background job: build an embedding index for another model from the
passages already stored in Postgres (specs/013-bedrock-models, FR-009, FR-010).

Paper by paper: each one's ChunkRefs are embedded with the index's model and
written to its collection under the same ids, then recorded, so a stopped
build resumes where it left off. Search and Chat keep using the active index
throughout; this one becomes active only once it holds every ready paper.
Switching to yet another model cancels the build, which stops before its
next paper.
"""

import asyncio
import logging
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ingestion.chunk import Chunk
from app.ingestion.embed import store_in_index
from app.models.chunk_ref import ChunkRef
from app.models.embedding_index import EmbeddingIndex, IndexStatus
from app.providers.errors import describe_failure
from app.providers.runtime import ModelChoice, refresh_provider_runtime
from app.search.indexes import (
    activate,
    missing_documents,
    ready_documents,
    record_document,
    target,
)

logger = logging.getLogger("ic_research.rebuild")


async def rebuild_embedding_index(ctx: dict, index_id: str) -> None:
    from app.ingestion.job import get_session_for_job

    async for session in get_session_for_job():
        await refresh_provider_runtime(session)
        await run_rebuild(session, uuid.UUID(index_id))


async def _still_building(session: AsyncSession, index: EmbeddingIndex) -> bool:
    """Read fresh: another request may have cancelled the build."""
    await session.refresh(index)
    return index.status == IndexStatus.BUILDING.value


async def run_rebuild(session: AsyncSession, index_id: uuid.UUID) -> None:
    index = await session.get(EmbeddingIndex, index_id)
    if index is None or index.status != IndexStatus.BUILDING.value:
        return
    ready = await ready_documents(session)
    missing = await missing_documents(session, index)
    index.documents_total = len(ready)
    index.documents_done = len(ready) - len(missing)
    await session.commit()

    refs = (await session.execute(select(ChunkRef))).scalars().all()
    index_target = target(index)
    for document in missing:
        if not await _still_building(session, index):
            logger.info("Build of %s stopped: %s", index.collection, index.status)
            return
        passages = sorted(
            (r for r in refs if r.document_id == document.id), key=lambda r: r.chunk_index
        )
        try:
            if passages:
                size = await asyncio.to_thread(
                    store_in_index,
                    index_target,
                    document.id,
                    document.project_id,
                    [ref.id for ref in passages],
                    [
                        Chunk(text=r.text, index=r.chunk_index, source_locator=r.source_locator)
                        for r in passages
                    ],
                )
                index.dimension = index.dimension or size
        except Exception as exc:  # noqa: BLE001 - the build stops; the active index stays
            logger.warning(
                "Build of %s stopped at %s", index.collection, document.id, exc_info=True
            )
            index.status = IndexStatus.FAILED.value
            index.error = describe_failure(
                exc, "reindex", ModelChoice(index.provider, index.model_name)
            )
            await session.commit()
            return
        await record_document(session, index.id, document.id)
        index.documents_done += 1
        await session.commit()

    # Papers that became ready meanwhile were written here by ingestion; any
    # that weren't (ingestion couldn't reach this model) still need a pass.
    if await missing_documents(session, index):
        await run_rebuild(session, index.id)
        return
    if await _still_building(session, index):
        await activate(session, index)
        await refresh_provider_runtime(session)
