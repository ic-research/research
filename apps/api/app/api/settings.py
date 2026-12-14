import asyncio
import copy
import logging
import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_session
from app.models.embedding_index import EmbeddingIndex
from app.models.provider_settings import SINGLETON_ID, ProviderSettings
from app.models.schemas import (
    BedrockModelsRead,
    ProviderSettingsCreate,
    ProviderSettingsRead,
    ProviderSettingsUpdate,
    ProviderTestRead,
    ProviderTestRequest,
    TaskModelRead,
    TaskModelWrite,
)
from app.providers.bedrock_catalog import (
    BedrockConnectionError,
    bedrock_regions,
    list_bedrock_models,
)
from app.providers.errors import PROVIDER_LABELS, describe_failure, require_structured
from app.providers.llm import build_chat_model
from app.providers.runtime import (
    CHAT_MODEL_CATALOG,
    CHAT_PROVIDERS,
    DEFAULT_TASK,
    EMBEDDING_PROVIDERS,
    NO_EMBEDDING_CHAT_PROVIDERS,
    PROVIDER_CATALOG,
    TASKS,
    ModelChoice,
    ProviderRuntime,
    catalog_accepts_images,
    env_runtime,
    mask_secret,
    merge_runtime,
    nonempty,
    providers_ready,
    refresh_provider_runtime,
)
from app.search.indexes import (
    activate,
    active_index,
    all_indexes,
    find_or_create,
    index_documents,
    passage_count,
    ready_documents,
)

logger = logging.getLogger("ic_research.settings")

router = APIRouter()


def _invalid(message: str, error: str = "invalid_provider") -> JSONResponse:
    return JSONResponse(status_code=422, content={"error": error, "message": message})


def _validate_chat_provider(value: str) -> str | JSONResponse:
    if value not in CHAT_PROVIDERS:
        return _invalid(
            f"Unsupported chat provider {value!r}. "
            "Choose openai, anthropic, openrouter, gemini, sarvam or bedrock.",
        )
    return value


def _validate_embedding_provider(value: str) -> str | JSONResponse:
    if value in NO_EMBEDDING_CHAT_PROVIDERS:
        return _invalid(
            "That chat provider has no embeddings API in this desk. Use OpenAI for embeddings.",
            error="unsupported_embedding_provider",
        )
    if value not in EMBEDDING_PROVIDERS:
        return _invalid(
            f"Unsupported embedding provider {value!r}. Choose openai or bedrock.",
        )
    return value


def _validate_region(value: str) -> str | JSONResponse:
    if value not in bedrock_regions():
        return _invalid(
            f"{value!r} isn't a region Bedrock runs in. Choose one from the list.",
            error="invalid_region",
        )
    return value


def _validate_model_name(value: str, field: str) -> str | JSONResponse:
    if not value.strip():
        return _invalid(f"{field} cannot be empty.", error="invalid_model")
    return value.strip()


def _to_read(runtime: ProviderRuntime) -> ProviderSettingsRead:
    return ProviderSettingsRead(
        chat_provider=runtime.chat_provider,
        chat_model_name=runtime.chat_model_name,
        embedding_provider=runtime.embedding_provider,
        embedding_model_name=runtime.embedding_model_name,
        openai_api_key_set=runtime.openai_api_key is not None,
        openai_api_key_masked=mask_secret(runtime.openai_api_key),
        anthropic_api_key_set=runtime.anthropic_api_key is not None,
        anthropic_api_key_masked=mask_secret(runtime.anthropic_api_key),
        openrouter_api_key_set=runtime.openrouter_api_key is not None,
        openrouter_api_key_masked=mask_secret(runtime.openrouter_api_key),
        gemini_api_key_set=runtime.gemini_api_key is not None,
        gemini_api_key_masked=mask_secret(runtime.gemini_api_key),
        sarvam_api_key_set=runtime.sarvam_api_key is not None,
        sarvam_api_key_masked=mask_secret(runtime.sarvam_api_key),
        bedrock_api_key_set=runtime.bedrock_api_key is not None,
        bedrock_api_key_masked=mask_secret(runtime.bedrock_api_key),
        bedrock_region=runtime.bedrock_region,
        bedrock_regions=bedrock_regions(),
        providers_ready=providers_ready(runtime),
        default_accepts_images=runtime.default_choice().accepts_images,
        tasks={
            task: TaskModelRead(
                provider=runtime.model_for(task).provider,
                model=runtime.model_for(task).model,
                accepts_images=runtime.model_for(task).accepts_images,
                follows_default=runtime.follows_default(task),
            )
            for task in TASKS
        },
        has_user_overrides=runtime.has_user_overrides,
        sources=runtime.sources,
        catalog=PROVIDER_CATALOG,
    )


def _new_row() -> ProviderSettings:
    return ProviderSettings(
        id=SINGLETON_ID,
        updated_at=datetime.now(timezone.utc),
    )


def _apply_non_key(row: ProviderSettings, field: str, value: str | None) -> None:
    setattr(row, field, nonempty(value))


def _apply_key(row: ProviderSettings, field: str, value: str | None, fields_set: set[str]) -> None:
    if field not in fields_set:
        return
    if value is None:
        setattr(row, field, None)
        return
    stripped = value.strip()
    if stripped == "":
        return
    setattr(row, field, stripped)


def _snapshot(row: ProviderSettings) -> dict:
    return {
        column.key: copy.deepcopy(getattr(row, column.key))
        for column in sa_inspect(ProviderSettings).columns
    }


def _restore(row: ProviderSettings, values: dict) -> None:
    for key, value in values.items():
        setattr(row, key, value)


def _apply_tasks(
    row: ProviderSettings, tasks: dict[str, TaskModelWrite | None]
) -> JSONResponse | None:
    """Per-task overrides (specs/013-bedrock-models, FR-004): null follows the
    default again; tasks left out keep what they have."""
    stored = dict(row.task_models or {})
    for task, choice in tasks.items():
        if task not in TASKS:
            return _invalid(
                f"Unknown task {task!r}. Choose chat, writing, evaluate or extend.",
                error="invalid_task",
            )
        if choice is None:
            stored.pop(task, None)
            continue
        provider = _validate_chat_provider(choice.provider.strip())
        if isinstance(provider, JSONResponse):
            return provider
        model = _validate_model_name(choice.model, f"{task} model")
        if isinstance(model, JSONResponse):
            return model
        # The curated catalog answers for its own providers; for Bedrock, what
        # the live list said when the model was chosen.
        images = (
            catalog_accepts_images(provider, model)
            if provider in CHAT_MODEL_CATALOG
            else choice.accepts_images
        )
        stored[task] = {"provider": provider, "model": model, "accepts_images": images}
    row.task_models = stored or None
    return None


def _not_ready(provider: str) -> JSONResponse:
    if provider == "bedrock":
        message = "Bedrock isn't set up yet. Add a Bedrock API key and a region under Keys first."
    else:
        label = PROVIDER_LABELS.get(provider, provider)
        message = f"{label} has no API key yet. Add one under Keys first."
    return _invalid(message, error="provider_not_ready")


def _check_ready(row: ProviderSettings, body: ProviderSettingsUpdate) -> JSONResponse | None:
    """A model can only be chosen from a provider with a key (scenario 2.3).
    Only the choices this request makes are checked: clearing a key is allowed."""
    runtime = merge_runtime(env_runtime(), row)
    ready = providers_ready(runtime)
    chosen: list[str] = []
    if {"chat_provider", "chat_model_name"} & body.model_fields_set:
        chosen.append(runtime.chat_provider)
    for task, choice in (body.tasks or {}).items():
        if choice is not None:
            chosen.append(runtime.model_for(task).provider)
    for provider in chosen:
        if not ready.get(provider, False):
            return _not_ready(provider)
    return None


async def _persist(session: AsyncSession, row: ProviderSettings) -> ProviderSettingsRead:
    row.updated_at = datetime.now(timezone.utc)
    await session.commit()
    await session.refresh(row)
    runtime = await refresh_provider_runtime(session)
    return _to_read(runtime)


@router.get("/settings/providers", response_model=ProviderSettingsRead)
async def get_provider_settings(session: AsyncSession = Depends(get_session)):
    runtime = await refresh_provider_runtime(session)
    return _to_read(runtime)


@router.post("/settings/providers", status_code=201, response_model=ProviderSettingsRead)
async def create_provider_settings(
    body: ProviderSettingsCreate,
    session: AsyncSession = Depends(get_session),
):
    existing = await session.get(ProviderSettings, SINGLETON_ID)
    if existing is not None:
        return JSONResponse(
            status_code=409,
            content={
                "error": "already_exists",
                "message": "Provider settings already exist. Use PUT to update them.",
            },
        )

    chat_provider = _validate_chat_provider(body.chat_provider.strip())
    if isinstance(chat_provider, JSONResponse):
        return chat_provider
    embedding_provider = _validate_embedding_provider(body.embedding_provider.strip())
    if isinstance(embedding_provider, JSONResponse):
        return embedding_provider
    chat_model = _validate_model_name(body.chat_model_name, "chat_model_name")
    if isinstance(chat_model, JSONResponse):
        return chat_model
    embedding_model = _validate_model_name(body.embedding_model_name, "embedding_model_name")
    if isinstance(embedding_model, JSONResponse):
        return embedding_model

    region = nonempty(body.bedrock_region)
    if region is not None:
        region = _validate_region(region)
        if isinstance(region, JSONResponse):
            return region

    row = _new_row()
    row.chat_provider = chat_provider
    row.chat_model_name = chat_model
    row.embedding_provider = embedding_provider
    row.embedding_model_name = embedding_model
    row.openai_api_key = nonempty(body.openai_api_key)
    row.anthropic_api_key = nonempty(body.anthropic_api_key)
    row.openrouter_api_key = nonempty(body.openrouter_api_key)
    row.gemini_api_key = nonempty(body.gemini_api_key)
    row.sarvam_api_key = nonempty(body.sarvam_api_key)
    row.bedrock_api_key = nonempty(body.bedrock_api_key)
    row.bedrock_region = region
    if not providers_ready(merge_runtime(env_runtime(), row)).get(chat_provider, False):
        return _not_ready(chat_provider)
    session.add(row)
    return await _persist(session, row)


@router.put("/settings/providers", response_model=ProviderSettingsRead)
async def update_provider_settings(
    body: ProviderSettingsUpdate,
    session: AsyncSession = Depends(get_session),
):
    row = await session.get(ProviderSettings, SINGLETON_ID)
    if row is None:
        row = _new_row()
        session.add(row)

    # A refused request changes nothing: the row is put back as it was.
    before = _snapshot(row)
    error = _apply_update(row, body)
    if error is None:
        error = _check_ready(row, body)
    switch_to = None
    if error is None:
        error, switch_to = await _check_embedding_change(session, row, body)
    if error is not None:
        _restore(row, before)
        return error
    if switch_to is not None:
        # Nothing to re-index: the change takes effect at once.
        await activate(session, switch_to)
    return await _persist(session, row)


async def _check_embedding_change(
    session: AsyncSession, row: ProviderSettings, body: ProviderSettingsUpdate
) -> tuple[JSONResponse | None, EmbeddingIndex | None]:
    """A different embedding model needs its own index (specs/013, FR-009):
    allowed at once when it would hold every ready paper already, otherwise
    refused, so the change goes through the confirmed switch."""
    if not {"embedding_provider", "embedding_model_name"} & body.model_fields_set:
        return None, None
    wanted = merge_runtime(env_runtime(), row)
    active = await active_index(session)
    provider, model = wanted.embedding_provider, wanted.embedding_model_name
    if (active.provider, active.model_name) == (provider, model):
        return None, None
    existing = next(
        (i for i in await all_indexes(session) if (i.provider, i.model_name) == (provider, model)),
        None,
    )
    ready = await ready_documents(session)
    held = await index_documents(session, existing.id) if existing else set()
    missing = [document for document in ready if document.id not in held]
    if not missing:
        return None, existing or await find_or_create(session, provider, model)
    passages = await passage_count(session, {document.id for document in missing})
    return (
        JSONResponse(
            status_code=409,
            content={
                "error": "reindex_required",
                "message": (
                    f"Changing the embedding model re-indexes {len(missing)} papers. "
                    "Use Change model under Retrieval to confirm it."
                ),
                "papers": len(missing),
                "passages": passages,
            },
        ),
        None,
    )


def _apply_update(row: ProviderSettings, body: ProviderSettingsUpdate) -> JSONResponse | None:
    fields_set = body.model_fields_set
    if "chat_provider" in fields_set:
        value = nonempty(body.chat_provider)
        if value is not None:
            checked = _validate_chat_provider(value)
            if isinstance(checked, JSONResponse):
                return checked
            row.chat_provider = checked
        else:
            _apply_non_key(row, "chat_provider", None)

    if "chat_model_name" in fields_set:
        value = nonempty(body.chat_model_name)
        if value is not None:
            checked = _validate_model_name(value, "chat_model_name")
            if isinstance(checked, JSONResponse):
                return checked
            row.chat_model_name = checked
        else:
            _apply_non_key(row, "chat_model_name", None)

    if "embedding_provider" in fields_set:
        value = nonempty(body.embedding_provider)
        if value is not None:
            checked = _validate_embedding_provider(value)
            if isinstance(checked, JSONResponse):
                return checked
            row.embedding_provider = checked
        else:
            _apply_non_key(row, "embedding_provider", None)

    if "embedding_model_name" in fields_set:
        value = nonempty(body.embedding_model_name)
        if value is not None:
            checked = _validate_model_name(value, "embedding_model_name")
            if isinstance(checked, JSONResponse):
                return checked
            row.embedding_model_name = checked
        else:
            _apply_non_key(row, "embedding_model_name", None)

    _apply_key(row, "openai_api_key", body.openai_api_key, fields_set)
    _apply_key(row, "anthropic_api_key", body.anthropic_api_key, fields_set)
    _apply_key(row, "openrouter_api_key", body.openrouter_api_key, fields_set)
    _apply_key(row, "gemini_api_key", body.gemini_api_key, fields_set)
    _apply_key(row, "sarvam_api_key", body.sarvam_api_key, fields_set)
    _apply_key(row, "bedrock_api_key", body.bedrock_api_key, fields_set)

    if "bedrock_region" in fields_set:
        value = nonempty(body.bedrock_region)
        if value is not None:
            checked = _validate_region(value)
            if isinstance(checked, JSONResponse):
                return checked
            row.bedrock_region = checked
        else:
            _apply_non_key(row, "bedrock_region", None)

    if "chat_provider" in fields_set or "chat_model_name" in fields_set:
        # The flag belongs to the model it was sent with.
        row.chat_model_accepts_images = body.chat_model_accepts_images

    if "tasks" in fields_set and body.tasks is not None:
        error = _apply_tasks(row, body.tasks)
        if error is not None:
            return error
    return None


# A refused or expired key and a wrong region are the researcher's to fix;
# AWS being unreachable or failing isn't (specs/013-bedrock-models, FR-003).
_LISTING_STATUS = {
    "key_refused": 422,
    "key_expired": 422,
    "region_unsupported": 422,
    "network": 502,
    "unexpected": 502,
}


@router.get("/settings/providers/bedrock/models", response_model=BedrockModelsRead)
async def get_bedrock_models(refresh: bool = False, session: AsyncSession = Depends(get_session)):
    """The chosen region's Bedrock models, from the researcher's own account.
    Never changes a saved setting, whatever happens."""
    runtime = await refresh_provider_runtime(session)
    if runtime.bedrock_api_key is None or runtime.bedrock_region is None:
        return JSONResponse(
            status_code=409,
            content={
                "error": "bedrock_not_configured",
                "message": "Add a Bedrock API key and choose a region first.",
            },
        )
    try:
        catalog = await asyncio.to_thread(
            list_bedrock_models, runtime.bedrock_api_key, runtime.bedrock_region, refresh
        )
    except BedrockConnectionError as exc:
        # The AWS error code only: messages can quote request details.
        logger.warning("Listing Bedrock models failed: %s (%s)", exc.reason, exc.detail)
        return JSONResponse(
            status_code=_LISTING_STATUS[exc.reason],
            content={"error": exc.reason, "message": exc.message},
        )
    return BedrockModelsRead(
        region=catalog.region,
        fetched_at=catalog.fetched_at,
        availability_checked=catalog.availability_checked,
        chat=[entry.as_dict() for entry in catalog.chat],
        embedding=[entry.as_dict() for entry in catalog.embedding],
    )


class _Ping(BaseModel):
    ok: bool = Field(description="Always true.")


PING_PROMPT = "This is a connection test. Answer with ok set to true."
TEST_TIMEOUT_SECONDS = 60


@router.post("/settings/providers/test", response_model=ProviderTestRead)
async def test_provider(body: ProviderTestRequest, session: AsyncSession = Depends(get_session)):
    """One minimal structured request through the same factory the task uses
    (specs/013-bedrock-models, FR-008). Billed, but tiny. A failed test is a
    result, not an error: it answers 200 with what the provider said."""
    runtime = await refresh_provider_runtime(session)
    task = body.task or DEFAULT_TASK
    if task not in (*TASKS, DEFAULT_TASK):
        return _invalid(
            f"Unknown task {task!r}. Choose chat, writing, evaluate or extend.",
            error="invalid_task",
        )
    if body.provider is not None or body.model is not None:
        provider, model = nonempty(body.provider), nonempty(body.model)
        if provider is None or model is None:
            return _invalid("Give both a provider and a model to test.", error="invalid_model")
        checked = _validate_chat_provider(provider)
        if isinstance(checked, JSONResponse):
            return checked
        choice = ModelChoice(checked, model)
    else:
        choice = runtime.model_for(task)
    if not providers_ready(runtime).get(choice.provider, False):
        return _not_ready(choice.provider)

    started = time.monotonic()
    try:
        structured = build_chat_model(choice).with_structured_output(_Ping)
        require_structured(
            await asyncio.wait_for(structured.ainvoke(PING_PROMPT), TEST_TIMEOUT_SECONDS)
        )
    except Exception as exc:  # noqa: BLE001 - every failure is the test's answer
        return ProviderTestRead(
            ok=False,
            provider=choice.provider,
            model=choice.model,
            message=describe_failure(exc, task, choice),
        )
    return ProviderTestRead(
        ok=True,
        provider=choice.provider,
        model=choice.model,
        latency_ms=round((time.monotonic() - started) * 1000),
    )


@router.delete("/settings/providers", status_code=204)
async def delete_provider_settings(session: AsyncSession = Depends(get_session)):
    row = await session.get(ProviderSettings, SINGLETON_ID)
    if row is not None:
        await session.delete(row)
        await session.commit()
    await refresh_provider_runtime(session)
    return Response(status_code=204)
