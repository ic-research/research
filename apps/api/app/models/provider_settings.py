from datetime import datetime

from sqlalchemy import Boolean, DateTime, Integer, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base

SINGLETON_ID = 1


class ProviderSettings(Base):
    """Singleton row of user-set provider overrides (Settings UI).

    Null columns mean "use the .env / process environment value." Agents never
    read this table directly — app.providers.runtime merges it with Settings.
    """

    __tablename__ = "provider_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    chat_provider: Mapped[str | None] = mapped_column(String, nullable=True)
    chat_model_name: Mapped[str | None] = mapped_column(String, nullable=True)
    embedding_provider: Mapped[str | None] = mapped_column(String, nullable=True)
    embedding_model_name: Mapped[str | None] = mapped_column(String, nullable=True)
    openai_api_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    anthropic_api_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    openrouter_api_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    gemini_api_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    sarvam_api_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    bedrock_api_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    bedrock_region: Mapped[str | None] = mapped_column(String, nullable=True)
    # Per-task overrides of the default chat model (specs/013-bedrock-models,
    # FR-004): {"chat" | "writing" | "evaluate" | "extend":
    # {"provider", "model", "accepts_images"}}. A missing task follows the
    # default, which stays in chat_provider / chat_model_name.
    task_models: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    # Whether the default model reads images, as the live Bedrock list said
    # when it was chosen; the curated providers' catalog answers for itself.
    chat_model_accepts_images: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
