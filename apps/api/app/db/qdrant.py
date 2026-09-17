import logging
import uuid
from functools import lru_cache

from qdrant_client import QdrantClient
from qdrant_client.models import (
    Distance,
    FieldCondition,
    Filter,
    MatchValue,
    PayloadSchemaType,
    VectorParams,
)

from app.config import get_settings

logger = logging.getLogger("efficio_research.qdrant")

# Chosen to match Voyage AI's voyage-3 embedding dimension (platform default embedder,
# see app/providers/embeddings.py); update if EMBEDDING_MODEL_NAME changes to a model
# with a different output dimension.
DEFAULT_EMBEDDING_DIM = 1024


@lru_cache
def get_qdrant_client() -> QdrantClient:
    return QdrantClient(url=get_settings().qdrant_url)


def ensure_collection(embedding_dim: int = DEFAULT_EMBEDDING_DIM) -> None:
    """Idempotently ensure the shared document_chunks collection exists with a
    document_id payload index, per platform research.md §3 (single collection,
    payload-filtered retrieval enforces per-document scoping at the query layer)."""
    client = get_qdrant_client()
    collection_name = get_settings().qdrant_collection

    if not client.collection_exists(collection_name):
        client.create_collection(
            collection_name=collection_name,
            vectors_config=VectorParams(size=embedding_dim, distance=Distance.COSINE),
        )
        client.create_payload_index(
            collection_name=collection_name,
            field_name="document_id",
            field_schema=PayloadSchemaType.KEYWORD,
        )
        client.create_payload_index(
            collection_name=collection_name,
            field_name="project_id",
            field_schema=PayloadSchemaType.KEYWORD,
        )


def delete_document_points(document_id: uuid.UUID) -> None:
    """Remove every Qdrant point tagged with this document_id. Missing collections
    or a down vector store must not block deleting the paper from Postgres."""
    try:
        client = get_qdrant_client()
        collection_name = get_settings().qdrant_collection
        if not client.collection_exists(collection_name):
            return
        client.delete(
            collection_name=collection_name,
            points_selector=Filter(
                must=[
                    FieldCondition(key="document_id", match=MatchValue(value=str(document_id))),
                ]
            ),
            wait=True,
        )
    except Exception:
        logger.warning("Could not delete Qdrant points for document %s", document_id, exc_info=True)
