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

logger = logging.getLogger("ic_research.providers")

CHAT_PROVIDERS = ("openai", "anthropic", "openrouter", "gemini", "sarvam", "bedrock")
EMBEDDING_PROVIDERS = ("openai", "voyage", "bedrock")
UI_EMBEDDING_PROVIDERS = ("openai",)
NO_EMBEDDING_CHAT_PROVIDERS = ("anthropic", "openrouter", "gemini", "sarvam")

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
    # Sarvam Token Factory's serverless models, which any Sarvam key can call
    # (specs/016-sarvam-models, FR-004). Provisioned ones (DeepSeek V4 Pro,
    # Kimi K3.1 Pro) need access arranged with Sarvam: custom IDs only.
    "sarvam": [
        "glm5.3-flash",
        "glm5.3",
        "gemma4",
        "sarvam-105b",
        "deepseekv4.1-flash-1017",
        "qwen38-27b",
    ],
}

# Curated models that don't read images, or where it's unclear; every other
# curated chat model does (specs/013-bedrock-models, scenario 2.4).
_TEXT_ONLY_CHAT_MODELS = {
    ("openrouter", "meta-llama/llama-3.3-70b-instruct"),
    ("openrouter", "deepseek/deepseek-chat"),
    # Text only, per Sarvam's models table (specs/016-sarvam-models).
    ("sarvam", "glm5.3"),
    ("sarvam", "sarvam-105b"),
}
_IMAGES_UNKNOWN_CHAT_MODELS = {("anthropic", "claude-3-5-haiku-latest")}


def catalog_accepts_images(provider: str, model: str) -> bool | None:
    """Whether a curated chat model reads images; None when it isn't curated
    (a custom ID, or Bedrock, whose live list answers instead)."""
    if model not in CHAT_MODEL_CATALOG.get(provider, []):
        return None
    if (provider, model) in _TEXT_ONLY_CHAT_MODELS:
        return False
    if (provider, model) in _IMAGES_UNKNOWN_CHAT_MODELS:
        return None
    return True


EMBEDDING_MODEL_CATALOG: dict[str, list[str]] = {
    "openai": ["text-embedding-3-large", "text-embedding-3-small"],
    "voyage": ["voyage-3", "voyage-3-lite"],
}

def _models(provider_id: str, catalog: dict[str, list[str]]) -> list[dict[str, str]]:
    return [{"id": name, "label": name} for name in catalog[provider_id]]


def _chat_models(provider_id: str) -> list[dict[str, Any]]:
    return [
        {**entry, "images": catalog_accepts_images(provider_id, entry["id"])}
        for entry in _models(provider_id, CHAT_MODEL_CATALOG)
    ]


PROVIDER_CATALOG: dict[str, list[dict[str, Any]]] = {
    "chat": [
        {"id": "openai", "label": "OpenAI", "models": _chat_models("openai")},
        {"id": "anthropic", "label": "Anthropic", "models": _chat_models("anthropic")},
        {"id": "openrouter", "label": "OpenRouter", "models": _chat_models("openrouter")},
        {"id": "gemini", "label": "Gemini", "models": _chat_models("gemini")},
        {"id": "sarvam", "label": "Sarvam", "models": _chat_models("sarvam")},
        # Listed from the account (GET /settings/providers/bedrock/models).
        {"id": "bedrock", "label": "Amazon Bedrock", "models": [], "live": True},
    ],
    "embedding": [
        {"id": "openai", "label": "OpenAI", "models": _models("openai", EMBEDDING_MODEL_CATALOG)},
        {"id": "bedrock", "label": "Amazon Bedrock", "models": [], "live": True},
    ],
}

# The AI tasks that can each have their own model (specs/013-bedrock-models,
# FR-004). Anything else, and a task without an override, uses the default.
TASKS = ("chat", "writing", "evaluate", "extend")
DEFAULT_TASK = "default"


@dataclass(frozen=True)
class ModelChoice:
    provider: str
    model: str
    # From the curated catalog or the live Bedrock list; None when unknown.
    accepts_images: bool | None = None


def _text(value: Any) -> str | None:
    return nonempty(value) if isinstance(value, str) else None


def parse_task_models(raw: Any) -> dict[str, ModelChoice]:
    """The stored per-task overrides; unknown tasks and malformed entries are
    ignored (that task follows the default) rather than failing every task."""
    if not isinstance(raw, dict):
        return {}
    choices: dict[str, ModelChoice] = {}
    for task, entry in raw.items():
        if task not in TASKS or not isinstance(entry, dict):
            continue
        provider = _text(entry.get("provider"))
        model = _text(entry.get("model"))
        if provider is None or model is None:
            logger.warning("Ignoring a malformed model override for %s", task)
            continue
        images = entry.get("accepts_images")
        choices[task] = ModelChoice(
            provider=provider,
            model=model,
            accepts_images=images if isinstance(images, bool) else None,
        )
    return choices


_SOURCE_FIELDS = (
    "chat_provider",
    "chat_model_name",
    "embedding_provider",
    "embedding_model_name",
    "openai_api_key",
    "anthropic_api_key",
    "openrouter_api_key",
    "gemini_api_key",
    "sarvam_api_key",
    "bedrock_api_key",
    "bedrock_region",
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
    sarvam_api_key: str | None = None
    bedrock_api_key: str | None = None
    bedrock_region: str | None = None
    task_models: dict[str, ModelChoice] = field(default_factory=dict)
    # Whether the default model reads images, when the catalog can't say.
    default_accepts_images: bool | None = None
    sources: dict[str, str | None] = field(default_factory=dict)
    has_user_overrides: bool = False

    def default_choice(self) -> ModelChoice:
        images = catalog_accepts_images(self.chat_provider, self.chat_model_name)
        return ModelChoice(
            provider=self.chat_provider,
            model=self.chat_model_name,
            accepts_images=images if images is not None else self.default_accepts_images,
        )

    def model_for(self, task: str = DEFAULT_TASK) -> ModelChoice:
        """The model a task runs on: its own override, or the default."""
        return self.task_models.get(task) or self.default_choice()

    def follows_default(self, task: str) -> bool:
        return task not in self.task_models


def providers_ready(runtime: ProviderRuntime) -> dict[str, bool]:
    """Which providers a model can be chosen from: those with a key, and for
    Bedrock a key and a region (specs/013-bedrock-models, scenario 2.3)."""
    return {
        "openai": runtime.openai_api_key is not None,
        "anthropic": runtime.anthropic_api_key is not None,
        "openrouter": runtime.openrouter_api_key is not None,
        "gemini": runtime.gemini_api_key is not None,
        "sarvam": runtime.sarvam_api_key is not None,
        "voyage": runtime.voyage_api_key is not None,
        "bedrock": runtime.bedrock_api_key is not None and runtime.bedrock_region is not None,
    }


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
        sarvam_api_key=nonempty(s.sarvam_api_key),
        bedrock_api_key=nonempty(s.bedrock_api_key),
        bedrock_region=nonempty(s.bedrock_region),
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
        "sarvam_api_key": settings.sarvam_api_key,
        "bedrock_api_key": settings.bedrock_api_key,
        "bedrock_region": settings.bedrock_region,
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
        "sarvam_api_key": row.sarvam_api_key,
        "bedrock_api_key": row.bedrock_api_key,
        "bedrock_region": row.bedrock_region,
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
        "sarvam_api_key": env.sarvam_api_key,
        "bedrock_api_key": env.bedrock_api_key,
        "bedrock_region": env.bedrock_region,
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

    task_models = parse_task_models(row.task_models)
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
        sarvam_api_key=values["sarvam_api_key"],
        bedrock_api_key=values["bedrock_api_key"],
        bedrock_region=values["bedrock_region"],
        task_models=task_models,
        # The flag belongs to the model it was saved with: an .env default
        # doesn't inherit it.
        default_accepts_images=(
            row.chat_model_accepts_images if sources.get("chat_model_name") == "user" else None
        ),
        sources=sources,
        has_user_overrides=any_override or bool(task_models),
    )


def get_provider_runtime() -> ProviderRuntime:
    return _runtime if _runtime is not None else env_runtime()


def set_provider_runtime(value: ProviderRuntime | None) -> None:
    global _runtime
    _runtime = value
    from app.providers.embeddings import build_embeddings, get_embeddings
    from app.providers.llm import get_chat_model

    get_chat_model.cache_clear()
    get_embeddings.cache_clear()
    build_embeddings.cache_clear()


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
