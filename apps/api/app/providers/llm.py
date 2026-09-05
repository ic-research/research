from functools import lru_cache

from langchain_core.language_models import BaseChatModel

from app.config import get_settings


@lru_cache
def get_chat_model() -> BaseChatModel:
    """The only place a chat-model vendor SDK is chosen (constitution Principle III).

    Every agent graph and route calls this factory instead of importing a vendor
    SDK directly, so swapping MODEL_PROVIDER never requires touching agent/API code.
    """
    settings = get_settings()

    if settings.model_provider == "anthropic":
        from langchain_anthropic import ChatAnthropic

        return ChatAnthropic(
            model=settings.chat_model_name,
            api_key=settings.anthropic_api_key,
        )

    if settings.model_provider == "openai":
        from langchain_openai import ChatOpenAI

        return ChatOpenAI(
            model=settings.chat_model_name,
            api_key=settings.openai_api_key,
        )

    raise ValueError(f"Unsupported MODEL_PROVIDER: {settings.model_provider!r}")
