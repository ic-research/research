from functools import lru_cache

from qdrant_client import QdrantClient
from qdrant_client.models import Distance, PayloadSchemaType, VectorParams

from app.config import get_settings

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
