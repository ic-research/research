from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Environment-driven bootstrap configuration.

    MODEL_PROVIDER / EMBEDDING_PROVIDER select which LangChain integration
    app/providers/* builds (constitution Principle III). User overrides from the
    Settings UI are stored in Postgres and merged on top of these values in
    app.providers.runtime — this class stays the .env / process-env source.
    """

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+asyncpg://ic_research:ic_research@localhost:5432/ic_research"
    qdrant_url: str = "http://localhost:6333"
    qdrant_collection: str = "document_chunks"
    redis_url: str = "redis://localhost:6379/0"

    model_provider: str = "anthropic"
    chat_model_name: str = "claude-sonnet-5"
    embedding_provider: str = "voyage"
    embedding_model_name: str = "voyage-3"
    anthropic_api_key: str | None = None
    openai_api_key: str | None = None
    openrouter_api_key: str | None = None
    gemini_api_key: str | None = None
    # Sarvam Token Factory (specs/016-sarvam-models): OpenAI-compatible.
    sarvam_api_key: str | None = None
    voyage_api_key: str | None = None
    # Amazon Bedrock (specs/013-bedrock-models): a Bedrock API key and the
    # region it calls. Optional bootstrap, like the other keys; Settings wins.
    bedrock_api_key: str | None = None
    bedrock_region: str | None = None

    max_document_size_bytes: int = 20 * 1024 * 1024
    max_document_pages: int = 100
    max_chat_image_bytes: int = 4 * 1024 * 1024
    max_chat_images: int = 8

    # DOI import (specs/009-arxiv-doi-import, FR-010): Unpaywall requires a
    # contact email on every request. Unset means Unpaywall is skipped — no
    # email is ever sent unless the owner sets this.
    unpaywall_email: str | None = None

    # Cross-project search (specs/010-cross-project-search, FR-004): meaning
    # results scoring below this cosine similarity aren't shown. Calibrated
    # 2026-10-02 against text-embedding-3-large on a real paper (tasks.md
    # T010): clear paraphrases scored 0.42-0.66 and unrelated or adjacent
    # topics 0.05-0.355, so 0.38 sits between them, favouring precision. A
    # vague but relevant question can score lower (0.36) and then shows no
    # passages. It's model-dependent: recalibrate if the embedding model changes.
    search_min_similarity: float = 0.38


@lru_cache
def get_settings() -> Settings:
    return Settings()
