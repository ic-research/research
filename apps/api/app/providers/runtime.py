"""Resolve chat/embedding config from user overrides, falling back to .env.

.env is the operator bootstrap (Docker, local venv, one-click image). The
Settings UI writes a singleton Postgres row; whichever field is set there wins.
The worker process does not share the API process's in-memory overlay, so it
must call refresh_provider_runtime() before embedding.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.models.provider_settings import SINGLETON_ID, ProviderSettings

logger = logging.getLogger("efficio_research.providers")

CHAT_PROVIDERS = ("openai", "anthropic", "openrouter", "gemini")
EMBEDDING_PROVIDERS = ("openai", "voyage")
UI_EMBEDDING_PROVIDERS = ("openai",)
NO_EMBEDDING_CHAT_PROVIDERS = ("anthropic", "openrouter", "gemini")

CHAT_MODEL_CATALOG: dict[str, list[str]] = {
    "openai": ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini", "o4-mini"],
    "anthropic": [
        "claude-sonnet-4-5",
        "claude-sonnet-4-0",
        "claude-sonnet-5",
        "claude-opus-4-1",
        "claude-opus-4-0",
        "claude-3-5-haiku-latest",
    ],
    "openrouter": [
        "openai/gpt-4o",
        "openai/gpt-4o-mini",
        "anthropic/claude-sonnet-4.5",
        "google/gemini-2.5-pro",
        "google/gemini-2.5-flash",
        "meta-llama/llama-3.3-70b-instruct",
        "deepseek/deepseek-chat",
    ],
    "gemini": [
        "gemini-2.5-pro",
        "gemini-2.5-flash",
        "gemini-2.5-flash-lite",
        "gemini-2.0-flash",
    ],
}

EMBEDDING_MODEL_CATALOG: dict[str, list[str]] = {
    "openai": ["text-embedding-3-large", "text-embedding-3-small"],
    "voyage": ["voyage-3", "voyage-3-lite"],
}

def _models(provider_id: str, catalog: dict[str, list[str]]) -> list[dict[str, str]]:
    return [{"id": name, "label": name} for name in catalog[provider_id]]


PROVIDER_CATALOG: dict[str, list[dict[str, Any]]] = {
    "chat": [
        {"id": "openai", "label": "OpenAI", "models": _models("openai", CHAT_MODEL_CATALOG)},
        {"id": "anthropic", "label": "Anthropic", "models": _models("anthropic", CHAT_MODEL_CATALOG)},
        {"id": "openrouter", "label": "OpenRouter", "models": _models("openrouter", CHAT_MODEL_CATALOG)},
        {"id": "gemini", "label": "Gemini", "models": _models("gemini", CHAT_MODEL_CATALOG)},
    ],
    "embedding": [
        {"id": "openai", "label": "OpenAI", "models": _models("openai", EMBEDDING_MODEL_CATALOG)},
    ],
}

_SOURCE_FIELDS = (
    "chat_provider",
    "chat_model_name",
    "embedding_provider",
    "embedding_model_name",
    "openai_api_key",
    "anthropic_api_key",
    "openrouter_api_key",
    "gemini_api_key",
)


@dataclass(frozen=True)
class ProviderRuntime:
    chat_provider: str
    chat_model_name: str
    embedding_provider: str
    embedding_model_name: str
    openai_api_key: str | None
    anthropic_api_key: str | None
    openrouter_api_key: str | None
    gemini_api_key: str | None
    voyage_api_key: str | None
    sources: dict[str, str | None] = field(default_factory=dict)
    has_user_overrides: bool = False


_runtime: ProviderRuntime | None = None


def nonempty(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped or None


def mask_secret(value: str | None) -> str | None:
    """Return a display mask; never the raw secret. Short values become bullets."""
    secret = nonempty(value)
    if secret is None:
        return None
    if len(secret) <= 8:
        return "••••"
    return f"{secret[:4]}…{secret[-4:]}"


def env_runtime(settings: Settings | None = None) -> ProviderRuntime:
    s = settings or get_settings()
    return ProviderRuntime(
        chat_provider=s.model_provider,
        chat_model_name=s.chat_model_name,
        embedding_provider=s.embedding_provider,
        embedding_model_name=s.embedding_model_name,
        openai_api_key=nonempty(s.openai_api_key),
        anthropic_api_key=nonempty(s.anthropic_api_key),
        openrouter_api_key=nonempty(s.openrouter_api_key),
        gemini_api_key=nonempty(s.gemini_api_key),
        voyage_api_key=nonempty(s.voyage_api_key),
        sources={name: "env" if _env_has(s, name) else None for name in _SOURCE_FIELDS},
        has_user_overrides=False,
    )


def _env_has(settings: Settings, field_name: str) -> bool:
    mapping = {
        "chat_provider": settings.model_provider,
        "chat_model_name": settings.chat_model_name,
        "embedding_provider": settings.embedding_provider,
        "embedding_model_name": settings.embedding_model_name,
        "openai_api_key": settings.openai_api_key,
        "anthropic_api_key": settings.anthropic_api_key,
        "openrouter_api_key": settings.openrouter_api_key,
        "gemini_api_key": settings.gemini_api_key,
    }
    return nonempty(mapping[field_name]) is not None


def merge_runtime(env: ProviderRuntime, row: ProviderSettings | None) -> ProviderRuntime:
    if row is None:
        return env

    sources: dict[str, str | None] = {}
    values: dict[str, str | None] = {}
    any_override = False

    user_values = {
        "chat_provider": row.chat_provider,
        "chat_model_name": row.chat_model_name,
        "embedding_provider": row.embedding_provider,
        "embedding_model_name": row.embedding_model_name,
        "openai_api_key": row.openai_api_key,
        "anthropic_api_key": row.anthropic_api_key,
        "openrouter_api_key": row.openrouter_api_key,
        "gemini_api_key": row.gemini_api_key,
    }
    env_values = {
        "chat_provider": env.chat_provider,
        "chat_model_name": env.chat_model_name,
        "embedding_provider": env.embedding_provider,
        "embedding_model_name": env.embedding_model_name,
        "openai_api_key": env.openai_api_key,
        "anthropic_api_key": env.anthropic_api_key,
        "openrouter_api_key": env.openrouter_api_key,
        "gemini_api_key": env.gemini_api_key,
    }

    for name in _SOURCE_FIELDS:
        user = nonempty(user_values[name])
        if user is not None:
            values[name] = user
            sources[name] = "user"
            any_override = True
        else:
            values[name] = env_values[name]
            sources[name] = env.sources.get(name)

    return ProviderRuntime(
        chat_provider=values["chat_provider"] or env.chat_provider,
        chat_model_name=values["chat_model_name"] or env.chat_model_name,
        embedding_provider=values["embedding_provider"] or env.embedding_provider,
        embedding_model_name=values["embedding_model_name"] or env.embedding_model_name,
        openai_api_key=values["openai_api_key"],
        anthropic_api_key=values["anthropic_api_key"],
        openrouter_api_key=values["openrouter_api_key"],
        gemini_api_key=values["gemini_api_key"],
        voyage_api_key=env.voyage_api_key,
        sources=sources,
        has_user_overrides=any_override,
    )


def get_provider_runtime() -> ProviderRuntime:
    return _runtime if _runtime is not None else env_runtime()


def set_provider_runtime(value: ProviderRuntime | None) -> None:
    global _runtime
    _runtime = value
    from app.providers.embeddings import get_embeddings
    from app.providers.llm import get_chat_model

    get_chat_model.cache_clear()
    get_embeddings.cache_clear()


async def load_merged_runtime(session: AsyncSession) -> ProviderRuntime:
    """Read the singleton row and merge with .env. Does not mutate process state."""
    row = await session.get(ProviderSettings, SINGLETON_ID)
    return merge_runtime(env_runtime(), row)


async def refresh_provider_runtime(session: AsyncSession) -> ProviderRuntime:
    """Load overrides from Postgres into this process and bust model caches."""
    try:
        runtime = await load_merged_runtime(session)
    except Exception:
        logger.warning("Could not load provider settings from the database; using .env")
        runtime = env_runtime()
    set_provider_runtime(runtime)
    return runtime
