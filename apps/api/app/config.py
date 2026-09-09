from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Environment-driven configuration. No provider SDK is chosen here directly —
    MODEL_PROVIDER only selects which LangChain integration app/providers/* builds
    (constitution Principle III)."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+asyncpg://efficio:efficio@localhost:5432/efficio"
    qdrant_url: str = "http://localhost:6333"
    qdrant_collection: str = "document_chunks"
    redis_url: str = "redis://localhost:6379/0"

    model_provider: str = "anthropic"
    chat_model_name: str = "claude-sonnet-5"
    embedding_provider: str = "voyage"
    embedding_model_name: str = "voyage-3"
    anthropic_api_key: str | None = None
    openai_api_key: str | None = None
    voyage_api_key: str | None = None

    max_document_size_bytes: int = 20 * 1024 * 1024
    max_document_pages: int = 100
    max_chat_image_bytes: int = 4 * 1024 * 1024
    max_chat_images: int = 8


@lru_cache
def get_settings() -> Settings:
    return Settings()
