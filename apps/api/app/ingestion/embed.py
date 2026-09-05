"""Embeds chunks and writes them to Qdrant, scoped by document_id payload
(platform research.md §3 — enforces FR-009/FR-015 scoping at the query layer).
"""
import uuid

from qdrant_client.models import PointStruct

from app.db.qdrant import ensure_collection, get_qdrant_client
from app.ingestion.chunk import Chunk
from app.providers.embeddings import get_embeddings


async def embed_and_store_chunks(document_id: uuid.UUID, chunks: list[Chunk]) -> list[uuid.UUID]:
    """Embeds each chunk and upserts it into Qdrant. Returns the chunk ids used
    (which are also the ChunkRef.id values the caller should persist to Postgres)."""
    if not chunks:
        return []

    embeddings = get_embeddings()
    vectors = embeddings.embed_documents([c.text for c in chunks])
    ensure_collection(embedding_dim=len(vectors[0]))

    client = get_qdrant_client()
    from app.config import get_settings

    chunk_ids = [uuid.uuid4() for _ in chunks]
    points = [
        PointStruct(
            id=str(chunk_id),
            vector=vector,
            payload={
                "document_id": str(document_id),
                "chunk_index": chunk.index,
                "source_locator": chunk.source_locator,
                # Duplicated from ChunkRef.text so the explainer's retrieve node
                # (app/agents/explainer/graph.py) can ground an answer from a
                # single Qdrant query, without a second Postgres round-trip on
                # the hot chat path. ChunkRef stays the source of truth for
                # listing/debugging (data-model.md).
                "text": chunk.text,
            },
        )
        for chunk_id, chunk, vector in zip(chunk_ids, chunks, vectors)
    ]
    client.upsert(collection_name=get_settings().qdrant_collection, points=points)
    return chunk_ids
