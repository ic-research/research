from functools import lru_cache

from langchain_core.language_models import BaseChatModel

from app.providers.runtime import get_provider_runtime


@lru_cache
def get_chat_model() -> BaseChatModel:
    """The only place a chat-model vendor SDK is chosen (constitution Principle III).

    Every agent graph and route calls this factory instead of importing a vendor
    SDK directly, so swapping the chat provider never requires touching agent/API
    code. Values come from Settings UI overrides merged with .env.
    """
    settings = get_provider_runtime()

    if settings.chat_provider == "anthropic":
        from langchain_anthropic import ChatAnthropic

        return ChatAnthropic(
            model=settings.chat_model_name,
            api_key=settings.anthropic_api_key,
        )

    if settings.chat_provider == "openai":
        from langchain_openai import ChatOpenAI

        return ChatOpenAI(
            model=settings.chat_model_name,
            api_key=settings.openai_api_key,
        )

    raise ValueError(f"Unsupported MODEL_PROVIDER: {settings.chat_provider!r}")
