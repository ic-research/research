import asyncio
import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_session
from app.models.provider_settings import SINGLETON_ID, ProviderSettings
from app.models.schemas import (
    BedrockModelsRead,
    ProviderSettingsCreate,
    ProviderSettingsRead,
    ProviderSettingsUpdate,
)
from app.providers.bedrock_catalog import (
    BedrockConnectionError,
    bedrock_regions,
    list_bedrock_models,
)
from app.providers.runtime import (
    CHAT_PROVIDERS,
    EMBEDDING_PROVIDERS,
    NO_EMBEDDING_CHAT_PROVIDERS,
    PROVIDER_CATALOG,
    ProviderRuntime,
    mask_secret,
    nonempty,
    providers_ready,
    refresh_provider_runtime,
)

logger = logging.getLogger("ic_research.settings")

router = APIRouter()


def _invalid(message: str, error: str = "invalid_provider") -> JSONResponse:
    return JSONResponse(status_code=422, content={"error": error, "message": message})


def _validate_chat_provider(value: str) -> str | JSONResponse:
    if value not in CHAT_PROVIDERS:
        return _invalid(
            f"Unsupported chat provider {value!r}. "
            "Choose openai, anthropic, openrouter, gemini or bedrock.",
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
            f"Unsupported embedding provider {value!r}. Choose openai.",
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
        bedrock_api_key_set=runtime.bedrock_api_key is not None,
        bedrock_api_key_masked=mask_secret(runtime.bedrock_api_key),
        bedrock_region=runtime.bedrock_region,
        bedrock_regions=bedrock_regions(),
        providers_ready=providers_ready(runtime),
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
    row.bedrock_api_key = nonempty(body.bedrock_api_key)
    row.bedrock_region = region
    session.add(row)
    return await _persist(session, row)


@router.put("/settings/providers", response_model=ProviderSettingsRead)
async def update_provider_settings(
    body: ProviderSettingsUpdate,
    session: AsyncSession = Depends(get_session),
):
    fields_set = body.model_fields_set
    row = await session.get(ProviderSettings, SINGLETON_ID)
    if row is None:
        row = _new_row()
        session.add(row)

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

    return await _persist(session, row)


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


@router.delete("/settings/providers", status_code=204)
async def delete_provider_settings(session: AsyncSession = Depends(get_session)):
    row = await session.get(ProviderSettings, SINGLETON_ID)
    if row is not None:
        await session.delete(row)
        await session.commit()
    await refresh_provider_runtime(session)
    return Response(status_code=204)
