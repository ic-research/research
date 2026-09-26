from functools import lru_cache

from langchain_core.language_models import BaseChatModel

from app.providers.runtime import get_provider_runtime

OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"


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

    if settings.chat_provider == "openrouter":
        from langchain_openai import ChatOpenAI

        return ChatOpenAI(
            model=settings.chat_model_name,
            api_key=settings.openrouter_api_key,
            base_url=OPENROUTER_BASE_URL,
            default_headers={
                "HTTP-Referer": "https://ic-research.local",
                "X-Title": "IC Research",
            },
        )

    if settings.chat_provider == "gemini":
        from langchain_google_genai import ChatGoogleGenerativeAI

        return ChatGoogleGenerativeAI(
            model=settings.chat_model_name,
            api_key=settings.gemini_api_key,
        )

    raise ValueError(f"Unsupported MODEL_PROVIDER: {settings.chat_provider!r}")
