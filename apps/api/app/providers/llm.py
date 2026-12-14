from functools import lru_cache

from langchain_core.language_models import BaseChatModel

from app.providers.runtime import DEFAULT_TASK, ModelChoice, get_provider_runtime

OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"
# Sarvam Token Factory speaks OpenAI's request format (specs/016-sarvam-models).
SARVAM_BASE_URL = "https://api.sarvam.ai/v2"
# The SDK retries 408, 409, 429 and 5xx with backoff, so a brief per-minute
# limit is ridden out before it counts as a failure (FR-008); a 402 (no
# credits left) isn't retried.
SARVAM_MAX_RETRIES = 2

# Bedrock calls: adaptive retries (4 attempts in all) ride out brief throttling
# before it counts as a failure (specs/013-bedrock-models, FR-012), and drafting
# an article can take minutes, longer than botocore's 60-second read timeout.
BEDROCK_MAX_ATTEMPTS = 4
BEDROCK_READ_TIMEOUT = 300
# Bedrock's default output limit is the model's, and some are small (Llama's
# is about 512 tokens): ask for the model's own limit, up to this.
BEDROCK_MAX_OUTPUT_TOKENS = 16384


@lru_cache
def get_chat_model(task: str = DEFAULT_TASK) -> BaseChatModel:
    """The only place a chat-model vendor SDK is chosen (constitution Principle III).

    Every agent graph and route calls this factory instead of importing a vendor
    SDK directly, so swapping the chat provider never requires touching agent/API
    code. Each task (chat, writing, evaluate, extend) gets the model chosen for
    it, or the default (specs/013-bedrock-models, FR-004). Values come from
    Settings UI overrides merged with .env; set_provider_runtime() clears this
    cache, so a change reaches the next call.
    """
    settings = get_provider_runtime()
    return build_chat_model(settings.model_for(task))


def build_chat_model(choice: ModelChoice) -> BaseChatModel:
    """A chat model for one provider and model, with the runtime's keys. Also
    used to test a choice that isn't saved yet."""
    settings = get_provider_runtime()

    if choice.provider == "anthropic":
        from langchain_anthropic import ChatAnthropic

        return ChatAnthropic(
            model=choice.model,
            api_key=settings.anthropic_api_key,
        )

    if choice.provider == "openai":
        from langchain_openai import ChatOpenAI

        return ChatOpenAI(
            model=choice.model,
            api_key=settings.openai_api_key,
        )

    if choice.provider == "openrouter":
        from langchain_openai import ChatOpenAI

        return ChatOpenAI(
            model=choice.model,
            api_key=settings.openrouter_api_key,
            base_url=OPENROUTER_BASE_URL,
            default_headers={
                "HTTP-Referer": "https://ic-research.local",
                "X-Title": "IC Research",
            },
        )

    if choice.provider == "sarvam":
        from langchain_openai import ChatOpenAI

        if not settings.sarvam_api_key:
            raise ValueError("Sarvam has no API key yet. Add it in Settings.")
        return ChatOpenAI(
            model=choice.model,
            api_key=settings.sarvam_api_key,
            base_url=SARVAM_BASE_URL,
            max_retries=SARVAM_MAX_RETRIES,
        )

    if choice.provider == "gemini":
        from langchain_google_genai import ChatGoogleGenerativeAI

        return ChatGoogleGenerativeAI(
            model=choice.model,
            api_key=settings.gemini_api_key,
        )

    if choice.provider == "bedrock":
        return _bedrock_chat_model(choice.model, settings.bedrock_api_key, settings.bedrock_region)

    raise ValueError(f"Unsupported MODEL_PROVIDER: {choice.provider!r}")


def _bedrock_chat_model(model: str, api_key: str | None, region: str | None) -> BaseChatModel:
    from botocore.config import Config
    from langchain_aws import ChatBedrockConverse
    from pydantic import SecretStr

    from app.providers.bedrock_catalog import foundation_model_id, model_maker

    if not api_key or not region:
        raise ValueError("Bedrock needs an API key and a region. Add them in Settings.")

    # The ID called stays `model` (a profile ID where the model needs one); the
    # maker and the foundation model tell langchain-aws what the model can do,
    # which it can't read from an `in.` (India) profile ID itself.
    chat = ChatBedrockConverse(
        model=model,
        base_model_id=foundation_model_id(model),
        provider=model_maker(model),
        region_name=region,
        api_key=SecretStr(api_key),
        config=Config(
            retries={"mode": "adaptive", "total_max_attempts": BEDROCK_MAX_ATTEMPTS},
            read_timeout=BEDROCK_READ_TIMEOUT,
        ),
    )
    known_limit = (chat.profile or {}).get("max_output_tokens")
    if known_limit:
        chat.max_tokens = min(known_limit, BEDROCK_MAX_OUTPUT_TOKENS)
    return chat
