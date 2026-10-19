"""Embedding indexes: one Qdrant collection per embedding model, one of them
active (specs/013-bedrock-models, FR-010, FR-011).

The active index is what ingestion writes to, and what Chat retrieval and
meaning search read. An index being built for another model is written to as
well, so a paper added during a rebuild is in both. Before this spec there
was one collection, `document_chunks`; on first use it's adopted as the
current model's index, without re-embedding anything.

Queries filter in Python, as app/api/lookups.py does: the test session
ignores SQL WHERE, and these tables hold a handful of rows.
"""

from __future__ import annotations

import logging
import re
import uuid
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.models.chunk_ref import ChunkRef
from app.models.document import Document, IngestionStatus
from app.models.embedding_index import EmbeddingIndex, EmbeddingIndexDocument, IndexStatus
from app.providers.runtime import get_provider_runtime

logger = logging.getLogger("ic_research.indexes")

COLLECTION_PREFIX = "chunks__"

# Meaning search's score floor per embedding model (spec 010, FR-004, now per
# model). Only text-embedding-3-large has been calibrated (2026-10-02); others
# start from the configured default until calibrated (T015).
CALIBRATED_CUTOFFS: dict[tuple[str, str], float] = {
    ("openai", "text-embedding-3-large"): 0.38,
}


@dataclass(frozen=True)
class IndexTarget:
    """What a reader or writer of an index needs, without a session."""

    index_id: uuid.UUID | None
    collection: str
    provider: str
    model: str
    similarity_cutoff: float


def legacy_collection() -> str:
    return get_settings().qdrant_collection


def collection_for(provider: str, model: str) -> str:
    """A new index's collection: `chunks__bedrock__amazon-titan-embed-text-v2-0`."""
    slug = re.sub(r"[^a-z0-9]+", "-", model.lower()).strip("-")
    return f"{COLLECTION_PREFIX}{provider}__{slug}"


def is_index_collection(name: str) -> bool:
    return name == legacy_collection() or name.startswith(COLLECTION_PREFIX)


def default_cutoff(provider: str, model: str) -> float:
    return CALIBRATED_CUTOFFS.get((provider, model), get_settings().search_min_similarity)


def target(index: EmbeddingIndex) -> IndexTarget:
    return IndexTarget(
        index_id=index.id,
        collection=index.collection,
        provider=index.provider,
        model=index.model_name,
        similarity_cutoff=index.similarity_cutoff,
    )


async def all_indexes(session: AsyncSession) -> list[EmbeddingIndex]:
    return list((await session.execute(select(EmbeddingIndex))).scalars().all())


async def index_documents(session: AsyncSession, index_id: uuid.UUID) -> set[uuid.UUID]:
    rows = (await session.execute(select(EmbeddingIndexDocument))).scalars().all()
    return {row.document_id for row in rows if row.index_id == index_id}


async def active_index(session: AsyncSession) -> EmbeddingIndex:
    """The index in use, adopting today's collection the first time."""
    indexes = await all_indexes(session)
    for index in indexes:
        if index.active:
            return index
    try:
        return await _adopt(session, indexes)
    except IntegrityError:
        # Another request adopted it at the same moment: use theirs.
        await session.rollback()
        for index in await all_indexes(session):
            if index.active:
                return index
        raise


async def _adopt(session: AsyncSession, indexes: list[EmbeddingIndex]) -> EmbeddingIndex:
    """Record the existing collection as the current model's index, with every
    paper that has passages in it. Nothing is re-embedded or copied."""
    runtime = get_provider_runtime()
    legacy = next((index for index in indexes if index.collection == legacy_collection()), None)
    if legacy is None:
        legacy = EmbeddingIndex(
            id=uuid.uuid4(),
            provider=runtime.embedding_provider,
            model_name=runtime.embedding_model_name,
            collection=legacy_collection(),
            status=IndexStatus.READY.value,
            active=True,
            similarity_cutoff=default_cutoff(
                runtime.embedding_provider, runtime.embedding_model_name
            ),
        )
        session.add(legacy)
    else:
        legacy.active = True
        legacy.status = IndexStatus.READY.value

    refs = (await session.execute(select(ChunkRef))).scalars().all()
    with_passages = {ref.document_id for ref in refs}
    recorded = await index_documents(session, legacy.id)
    for document_id in with_passages - recorded:
        session.add(EmbeddingIndexDocument(index_id=legacy.id, document_id=document_id))
    legacy.documents_total = legacy.documents_done = len(with_passages | recorded)
    await session.commit()
    logger.info(
        "Adopted %s as the %s/%s index (%d papers)",
        legacy.collection,
        legacy.provider,
        legacy.model_name,
        legacy.documents_total,
    )
    return legacy


async def live_indexes(session: AsyncSession) -> list[EmbeddingIndex]:
    """Where new passages go: the active index, then any being built."""
    active = await active_index(session)
    building = [
        index
        for index in await all_indexes(session)
        if index.status == IndexStatus.BUILDING.value and index.id != active.id
    ]
    return [active, *building]


async def record_document(
    session: AsyncSession, index_id: uuid.UUID, document_id: uuid.UUID
) -> None:
    """Note that a paper's passages are in an index (not committed)."""
    if document_id not in await index_documents(session, index_id):
        session.add(EmbeddingIndexDocument(index_id=index_id, document_id=document_id))


# --- Switching models (T013) ------------------------------------------------


async def ready_documents(session: AsyncSession) -> list[Document]:
    documents = (await session.execute(select(Document))).scalars().all()
    return [d for d in documents if d.ingestion_status == IngestionStatus.READY]


async def missing_documents(session: AsyncSession, index: EmbeddingIndex) -> list[Document]:
    """Ready papers the index doesn't hold yet. None missing: it's current."""
    held = await index_documents(session, index.id)
    return [d for d in await ready_documents(session) if d.id not in held]


async def passage_count(session: AsyncSession, document_ids: set[uuid.UUID]) -> int:
    refs = (await session.execute(select(ChunkRef))).scalars().all()
    return sum(1 for ref in refs if ref.document_id in document_ids)


async def find_or_create(session: AsyncSession, provider: str, model: str) -> EmbeddingIndex:
    """The index for this model, created (not yet building) when there's none."""
    for index in await all_indexes(session):
        if (index.provider, index.model_name) == (provider, model):
            return index
    index = EmbeddingIndex(
        id=uuid.uuid4(),
        provider=provider,
        model_name=model,
        collection=collection_for(provider, model),
        status=IndexStatus.CANCELLED.value,
        active=False,
        documents_total=0,
        documents_done=0,
        similarity_cutoff=default_cutoff(provider, model),
    )
    session.add(index)
    return index


async def activate(session: AsyncSession, index: EmbeddingIndex) -> None:
    """Make `index` the one in use, in one transaction, and record its model
    in the saved settings so Reset and .env stay meaningful (plan decision 8).
    The caller refreshes the runtime after this commits."""
    from app.models.provider_settings import SINGLETON_ID, ProviderSettings

    for other in await all_indexes(session):
        if other.active and other.id != index.id:
            other.active = False
    # Only one row may be active: clear the old one before setting the new.
    await session.flush()
    index.active = True
    index.status = IndexStatus.READY.value
    index.error = None
    row = await session.get(ProviderSettings, SINGLETON_ID)
    if row is None:
        row = ProviderSettings(id=SINGLETON_ID)
        session.add(row)
    row.embedding_provider = index.provider
    row.embedding_model_name = index.model_name
    await session.commit()
    logger.info("Embedding index %s/%s is now active", index.provider, index.model_name)
