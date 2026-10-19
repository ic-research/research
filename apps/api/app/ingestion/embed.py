"""Embeds chunks and writes them to Qdrant, scoped by document_id payload
(platform research.md §3 — enforces FR-009/FR-015 scoping at the query layer).

Each embedding index has its own collection and model
(specs/013-bedrock-models, FR-011): passages go to the active index and to
any being built, under the same point ids (the ChunkRef ids).
"""
import logging
import uuid

from qdrant_client.models import PointStruct

from app.db.qdrant import ensure_collection, get_qdrant_client
from app.ingestion.chunk import Chunk
from app.providers.embeddings import build_embeddings, get_embeddings
from app.search.indexes import IndexTarget

logger = logging.getLogger("ic_research.ingestion")


def _points(document_id, project_id, chunk_ids, chunks, vectors) -> list[PointStruct]:
    return [
        PointStruct(
            id=str(chunk_id),
            vector=vector,
            payload={
                "document_id": str(document_id),
                "project_id": str(project_id) if project_id else None,
                "chunk_index": chunk.index,
                "source_locator": chunk.source_locator,
                # Duplicated from ChunkRef.text so the explainer's retrieve node
                # can ground an answer from a single Qdrant query, without a
                # second Postgres round-trip on the hot chat path.
                "text": chunk.text,
            },
        )
        for chunk_id, chunk, vector in zip(chunk_ids, chunks, vectors)
    ]


def store_in_index(
    target: IndexTarget,
    document_id: uuid.UUID,
    project_id: uuid.UUID | None,
    chunk_ids: list[uuid.UUID],
    chunks: list[Chunk],
) -> int:
    """Embeds the chunks with the index's own model and upserts them into its
    collection. Returns the vector size."""
    vectors = build_embeddings(target.provider, target.model).embed_documents(
        [c.text for c in chunks]
    )
    ensure_collection(embedding_dim=len(vectors[0]), collection_name=target.collection)
    get_qdrant_client().upsert(
        collection_name=target.collection,
        points=_points(document_id, project_id, chunk_ids, chunks, vectors),
    )
    return len(vectors[0])


async def embed_and_store_chunks(
    document_id: uuid.UUID,
    chunks: list[Chunk],
    project_id: uuid.UUID | None = None,
    targets: list[IndexTarget] | None = None,
) -> tuple[list[uuid.UUID], list[IndexTarget]]:
    """Embeds each chunk into every target index. Returns the chunk ids used
    (also the ChunkRef.id values the caller persists) and the indexes written.

    The first target is the active index: its failure fails ingestion. One
    being built that fails only misses this paper, which its rebuild picks up.
    Without targets, the configured model and the original collection.
    """
    if not chunks:
        return [], []

    chunk_ids = [uuid.uuid4() for _ in chunks]
    if not targets:
        from app.config import get_settings

        vectors = get_embeddings().embed_documents([c.text for c in chunks])
        ensure_collection(embedding_dim=len(vectors[0]))
        get_qdrant_client().upsert(
            collection_name=get_settings().qdrant_collection,
            points=_points(document_id, project_id, chunk_ids, chunks, vectors),
        )
        return chunk_ids, []

    active, *building = targets
    store_in_index(active, document_id, project_id, chunk_ids, chunks)
    written = [active]
    for target in building:
        try:
            store_in_index(target, document_id, project_id, chunk_ids, chunks)
            written.append(target)
        except Exception:  # noqa: BLE001 - the rebuild will index this paper later
            logger.warning(
                "Couldn't add document %s to the index being built (%s)",
                document_id,
                target.collection,
                exc_info=True,
            )
    return chunk_ids, written
