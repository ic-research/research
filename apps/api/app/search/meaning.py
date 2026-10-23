"""Meaning search across every paper in every project
(specs/010-cross-project-search, FR-003/FR-004/FR-005/FR-009).

The query is embedded through the same provider layer ingestion uses
(constitution Principle III), with the active embedding index's own model,
and compared with every passage in that index's collection, with no project
or paper filter (specs/013-bedrock-models, FR-011). Only passages from
papers that still exist are returned: the index can outlive a paper
deleted mid-ingestion (plan.md).

Every way this can't run is a MeaningUnavailable with a code and a
message, so the caller can still show word results (FR-009).
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.lookups import project_ids_by_document
from app.db.qdrant import get_qdrant_client
from app.models.document import Document
from app.providers.embeddings import build_embeddings
from app.providers.runtime import get_provider_runtime
from app.search.indexes import active_index
from app.search.text import plain_text

logger = logging.getLogger("ic_research.search")

FETCH_LIMIT = 40  # over-fetch: some are dropped for missing papers or the per-paper cap
MAX_PASSAGES = 10
PASSAGES_PER_PAPER = 3
SNIPPET_LENGTH = 240
_KEY_FOR_PROVIDER = {
    "openai": "openai_api_key",
    "voyage": "voyage_api_key",
    "bedrock": "bedrock_api_key",
}

MESSAGES = {
    "no_embedding_key": "Meaning search needs an embedding API key. Add one in Settings.",
    "provider_failed": "Meaning search couldn't reach the embedding provider. Try again.",
    "index_unavailable": "Meaning search is unavailable: the search index can't be reached.",
    "model_mismatch": (
        "Meaning search needs the embedding model the papers were indexed with. "
        "Switch back to it in Settings."
    ),
}


class MeaningUnavailable(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(MESSAGES[code])
        self.code = code
        self.message = MESSAGES[code]


@dataclass(frozen=True)
class PassageHit:
    project_id: uuid.UUID
    document_id: uuid.UUID
    title: str  # the paper's
    source_filename: str  # to find its page (T005)
    snippet: str
    # The most specific heading the passage sits under, or None when the
    # paper had no headings ("chunk 12" means nothing to a reader).
    section: str | None
    similarity: float
    # The passage's readable text, for finding its page (T005).
    text: str
    page: int | None = None


def _section(locator: str | None) -> str | None:
    last = (locator or "").split(" > ")[-1]
    section = plain_text(last)
    if not section or section.lower().startswith("chunk "):
        return None
    return section


def _snippet(text: str) -> str:
    if len(text) <= SNIPPET_LENGTH:
        return text
    cut = text.rfind(" ", 0, SNIPPET_LENGTH)
    return text[: cut if cut > SNIPPET_LENGTH // 2 else SNIPPET_LENGTH] + "…"


def _has_embedding_key(provider: str) -> bool:
    runtime = get_provider_runtime()
    key_field = _KEY_FOR_PROVIDER.get(provider)
    return key_field is None or bool(getattr(runtime, key_field, None))


def _collection_size(client, name: str) -> int | None:
    vectors = client.get_collection(name).config.params.vectors
    return getattr(vectors, "size", None)  # None for named vectors: no single size


async def search_meaning(session: AsyncSession, query: str) -> list[PassageHit]:
    """The passages closest in meaning to `query`, best first, from papers
    that still exist. Raises MeaningUnavailable when it can't run."""
    index = await active_index(session)
    if not _has_embedding_key(index.provider):
        raise MeaningUnavailable("no_embedding_key")

    try:
        embeddings = build_embeddings(index.provider, index.model_name)
        vector = await asyncio.to_thread(embeddings.embed_query, query)
    except Exception as exc:  # noqa: BLE001 - any provider failure means the same to the reader
        logger.warning("Search query embedding failed: %s", exc)
        raise MeaningUnavailable("provider_failed") from exc

    collection = index.collection
    client = get_qdrant_client()
    try:
        if not await asyncio.to_thread(client.collection_exists, collection):
            return []  # nothing has been indexed yet
        size = await asyncio.to_thread(_collection_size, client, collection)
        if size is not None and size != len(vector):
            raise MeaningUnavailable("model_mismatch")
        response = await asyncio.to_thread(
            lambda: client.query_points(
                collection_name=collection,
                query=vector,
                limit=FETCH_LIMIT,
                score_threshold=index.similarity_cutoff,
                with_payload=True,
            )
        )
    except MeaningUnavailable:
        raise
    except Exception as exc:  # noqa: BLE001 - a down or broken index reads the same
        logger.warning("Search index query failed: %s", exc)
        raise MeaningUnavailable("index_unavailable") from exc

    documents = {
        str(document.id): document
        for document in (await session.execute(select(Document))).scalars().all()
    }
    memberships = await project_ids_by_document(session)
    first_project = {str(document_id): ids[0] for document_id, ids in memberships.items()}
    hits: list[PassageHit] = []
    per_paper: dict[str, int] = {}
    for point in sorted(response.points, key=lambda p: p.score, reverse=True):
        payload = point.payload or {}
        document = documents.get(str(payload.get("document_id")))
        if document is None or str(document.id) not in first_project:
            continue  # an orphaned passage from a deleted paper (FR-005)
        key = str(document.id)
        if per_paper.get(key, 0) >= PASSAGES_PER_PAPER:
            continue
        per_paper[key] = per_paper.get(key, 0) + 1
        text = plain_text(payload.get("text"))
        hits.append(
            PassageHit(
                project_id=first_project[str(document.id)],
                document_id=document.id,
                title=document.title,
                source_filename=document.source_filename,
                snippet=_snippet(text),
                section=_section(payload.get("source_locator")),
                similarity=float(point.score),
                text=text,
            )
        )
        if len(hits) >= MAX_PASSAGES:
            break
    return hits
