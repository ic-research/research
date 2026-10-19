"""Changing the embedding model safely (specs/013-bedrock-models, User Story 4).

GET /settings/embeddings says which index is active, any build and its
progress, and what a switch would re-index. POST /settings/embeddings/switch
changes the model: at once when nothing needs indexing (no papers, or the
model's index already holds them all), otherwise only once confirmed, by
building the new index in the background while Search and Chat keep using
the old one. POST /settings/embeddings/resume picks up a stopped build.
"""

import uuid

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.redis import get_arq_pool
from app.db.session import get_session
from app.models.embedding_index import EmbeddingIndex, IndexStatus
from app.models.schemas import (
    EmbeddingIndexRead,
    EmbeddingResumeRequest,
    EmbeddingSettingsRead,
    EmbeddingSwitchRequest,
)
from app.providers.errors import PROVIDER_LABELS
from app.providers.runtime import providers_ready, refresh_provider_runtime
from app.search.indexes import (
    activate,
    active_index,
    all_indexes,
    find_or_create,
    index_documents,
    missing_documents,
    passage_count,
    ready_documents,
)

router = APIRouter()

EMBEDDING_PROVIDERS_FOR_INDEXES = ("openai", "bedrock", "voyage")


def _invalid(message: str, error: str) -> JSONResponse:
    return JSONResponse(status_code=422, content={"error": error, "message": message})


async def enqueue_rebuild(index_id: uuid.UUID) -> None:
    pool = await get_arq_pool()
    await pool.enqueue_job("rebuild_embedding_index", str(index_id))


async def _read(
    session: AsyncSession, index: EmbeddingIndex, ready: set[uuid.UUID]
) -> EmbeddingIndexRead:
    held = await index_documents(session, index.id)
    return EmbeddingIndexRead(
        id=index.id,
        provider=index.provider,
        model=index.model_name,
        status=index.status,
        active=index.active,
        documents_total=index.documents_total,
        documents_done=index.documents_done,
        error=index.error,
        current=ready <= held,
        similarity_cutoff=index.similarity_cutoff,
    )


async def embedding_state(session: AsyncSession) -> EmbeddingSettingsRead:
    active = await active_index(session)
    ready = {document.id for document in await ready_documents(session)}
    indexes = await all_indexes(session)
    # The build in progress, else the last one that stopped (to resume it).
    building = next((i for i in indexes if i.status == IndexStatus.BUILDING.value), None)
    if building is None:
        stopped = [i for i in indexes if i.status == IndexStatus.FAILED.value and not i.active]
        building = max(
            stopped, key=lambda i: (i.updated_at is not None, i.updated_at), default=None
        )
    return EmbeddingSettingsRead(
        active=await _read(session, active, ready),
        building=await _read(session, building, ready) if building else None,
        indexes=[await _read(session, index, ready) for index in indexes],
        papers=len(ready),
        passages=await passage_count(session, ready),
    )


async def _cancel_builds(session: AsyncSession, keep: uuid.UUID | None = None) -> None:
    """Another switch replaces a build in progress; it stops before its next paper."""
    for index in await all_indexes(session):
        if index.status == IndexStatus.BUILDING.value and index.id != keep:
            index.status = IndexStatus.CANCELLED.value


def _reindex_message(model: str, papers: int, passages: int) -> str:
    noun = "paper" if papers == 1 else "papers"
    return (
        f"Switching to {model} re-indexes {papers} {noun} ({passages} passages), which the "
        "provider bills for. Search and Chat keep using the current model until it's done."
    )


@router.get("/settings/embeddings", response_model=EmbeddingSettingsRead)
async def get_embedding_settings(session: AsyncSession = Depends(get_session)):
    await refresh_provider_runtime(session)
    return await embedding_state(session)


@router.post("/settings/embeddings/switch", response_model=EmbeddingSettingsRead)
async def switch_embedding_model(
    body: EmbeddingSwitchRequest, session: AsyncSession = Depends(get_session)
):
    runtime = await refresh_provider_runtime(session)
    provider, model = body.provider.strip(), body.model.strip()
    if provider not in EMBEDDING_PROVIDERS_FOR_INDEXES:
        return _invalid(
            f"Unsupported embedding provider {provider!r}. Choose openai or bedrock.",
            "invalid_provider",
        )
    if not model:
        return _invalid("Choose an embedding model.", "invalid_model")
    if not providers_ready(runtime).get(provider, False):
        label = PROVIDER_LABELS.get(provider, provider)
        return _invalid(
            f"{label} isn't set up yet. Add its key under Keys first.", "provider_not_ready"
        )

    active = await active_index(session)
    if (active.provider, active.model_name) == (provider, model):
        # Back to the model in use: any build in progress stops.
        await _cancel_builds(session)
        await session.commit()
        return await embedding_state(session)

    index = await find_or_create(session, provider, model)
    missing = await missing_documents(session, index)
    if not missing:
        # Nothing to index: no papers, or this model's index already holds them all.
        await _cancel_builds(session)
        await activate(session, index)
        await refresh_provider_runtime(session)
        return await embedding_state(session)

    passages = await passage_count(session, {document.id for document in missing})
    if not body.confirm:
        await session.rollback()
        return JSONResponse(
            status_code=409,
            content={
                "error": "confirm_reindex",
                "message": _reindex_message(model, len(missing), passages),
                "papers": len(missing),
                "passages": passages,
            },
        )

    await _cancel_builds(session, keep=index.id)
    ready = await ready_documents(session)
    index.status = IndexStatus.BUILDING.value
    index.error = None
    index.documents_total = len(ready)
    index.documents_done = len(ready) - len(missing)
    await session.commit()
    await enqueue_rebuild(index.id)
    return JSONResponse(
        status_code=202,
        content=(await embedding_state(session)).model_dump(mode="json"),
    )


@router.post("/settings/embeddings/resume", response_model=EmbeddingSettingsRead)
async def resume_embedding_build(
    body: EmbeddingResumeRequest, session: AsyncSession = Depends(get_session)
):
    """Pick a stopped build up where it left off: papers already done are skipped."""
    runtime = await refresh_provider_runtime(session)
    index = await session.get(EmbeddingIndex, body.index_id)
    if index is None or index.active:
        return JSONResponse(
            status_code=404,
            content={"error": "not_found", "message": "There's no stopped build to resume."},
        )
    if index.status not in (IndexStatus.FAILED.value, IndexStatus.CANCELLED.value):
        return JSONResponse(
            status_code=409,
            content={"error": "not_stopped", "message": "That build isn't stopped."},
        )
    if not providers_ready(runtime).get(index.provider, False):
        label = PROVIDER_LABELS.get(index.provider, index.provider)
        return _invalid(
            f"{label} isn't set up yet. Add its key under Keys first.", "provider_not_ready"
        )

    await _cancel_builds(session, keep=index.id)
    index.status = IndexStatus.BUILDING.value
    index.error = None
    await session.commit()
    await enqueue_rebuild(index.id)
    return JSONResponse(
        status_code=202,
        content=(await embedding_state(session)).model_dump(mode="json"),
    )
