from datetime import datetime

from sqlalchemy import DateTime, Integer, String, Text, func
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
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
