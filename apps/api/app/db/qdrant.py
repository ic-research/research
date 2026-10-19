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

logger = logging.getLogger("ic_research.qdrant")

# Chosen to match Voyage AI's voyage-3 embedding dimension (platform default embedder,
# see app/providers/embeddings.py); update if EMBEDDING_MODEL_NAME changes to a model
# with a different output dimension.
DEFAULT_EMBEDDING_DIM = 1024


@lru_cache
def get_qdrant_client() -> QdrantClient:
    return QdrantClient(url=get_settings().qdrant_url)


def ensure_collection(
    embedding_dim: int = DEFAULT_EMBEDDING_DIM, collection_name: str | None = None
) -> None:
    """Idempotently ensure an index's collection exists with document_id and
    project_id payload indexes, per platform research.md §3 (payload-filtered
    retrieval enforces per-document scoping at the query layer). Without a
    name, the original shared collection; each embedding model has its own
    (specs/013-bedrock-models, FR-011)."""
    client = get_qdrant_client()
    collection_name = collection_name or get_settings().qdrant_collection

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
    """Remove every Qdrant point tagged with this document_id, from every
    embedding index's collection (specs/013-bedrock-models). Missing
    collections or a down vector store must not block deleting the paper from
    Postgres."""
    from app.search.indexes import is_index_collection

    try:
        client = get_qdrant_client()
        names = [c.name for c in client.get_collections().collections if is_index_collection(c.name)]
    except Exception:
        logger.warning("Could not delete Qdrant points for document %s", document_id, exc_info=True)
        return
    for collection_name in names:
        try:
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
            logger.warning(
                "Could not delete Qdrant points for document %s from %s",
                document_id,
                collection_name,
                exc_info=True,
            )
