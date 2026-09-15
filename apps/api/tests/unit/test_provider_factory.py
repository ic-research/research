"""Verifies constitution Principle III / platform SC-006: swapping the
configured provider is a config-only change — no agent/route code branches on
which provider is active, only these two factories do."""
import pytest

from app.providers.runtime import ProviderRuntime


def _runtime(**overrides) -> ProviderRuntime:
    values = dict(
        chat_provider="anthropic",
        chat_model_name="claude-sonnet-5",
        embedding_provider="openai",
        embedding_model_name="text-embedding-3-large",
        openai_api_key=None,
        anthropic_api_key="x",
        openrouter_api_key=None,
        gemini_api_key=None,
        voyage_api_key=None,
    )
    values.update(overrides)
    return ProviderRuntime(**values)


def test_get_chat_model_selects_anthropic_by_provider_setting(monkeypatch):
    from app.providers import llm

    llm.get_chat_model.cache_clear()
    monkeypatch.setattr(llm, "get_provider_runtime", lambda: _runtime(chat_provider="anthropic"))

    from langchain_anthropic import ChatAnthropic

    model = llm.get_chat_model()
    assert isinstance(model, ChatAnthropic)
    llm.get_chat_model.cache_clear()


def test_get_chat_model_selects_openai_by_provider_setting(monkeypatch):
    from app.providers import llm

    llm.get_chat_model.cache_clear()
    monkeypatch.setattr(
        llm,
        "get_provider_runtime",
        lambda: _runtime(chat_provider="openai", openai_api_key="x", anthropic_api_key=None),
    )

    from langchain_openai import ChatOpenAI

    model = llm.get_chat_model()
    assert isinstance(model, ChatOpenAI)
    llm.get_chat_model.cache_clear()


def test_get_chat_model_selects_openrouter_by_provider_setting(monkeypatch):
    from app.providers import llm

    llm.get_chat_model.cache_clear()
    monkeypatch.setattr(
        llm,
        "get_provider_runtime",
        lambda: _runtime(
            chat_provider="openrouter",
            chat_model_name="openai/gpt-4o",
            openrouter_api_key="x",
            anthropic_api_key=None,
        ),
    )

    from langchain_openai import ChatOpenAI

    from app.providers.llm import OPENROUTER_BASE_URL

    model = llm.get_chat_model()
    assert isinstance(model, ChatOpenAI)
    base = str(getattr(model, "openai_api_base", None) or getattr(model, "base_url", "") or "")
    assert OPENROUTER_BASE_URL in base or "openrouter.ai" in base
    llm.get_chat_model.cache_clear()


def test_get_chat_model_selects_gemini_by_provider_setting(monkeypatch):
    from app.providers import llm

    llm.get_chat_model.cache_clear()
    monkeypatch.setattr(
        llm,
        "get_provider_runtime",
        lambda: _runtime(
            chat_provider="gemini",
            chat_model_name="gemini-2.5-flash",
            gemini_api_key="x",
            anthropic_api_key=None,
        ),
    )

    from langchain_google_genai import ChatGoogleGenerativeAI

    model = llm.get_chat_model()
    assert isinstance(model, ChatGoogleGenerativeAI)
    llm.get_chat_model.cache_clear()


def test_get_chat_model_rejects_unknown_provider(monkeypatch):
    from app.providers import llm

    llm.get_chat_model.cache_clear()
    monkeypatch.setattr(llm, "get_provider_runtime", lambda: _runtime(chat_provider="not-a-real-provider"))

    with pytest.raises(ValueError, match="Unsupported MODEL_PROVIDER"):
        llm.get_chat_model()
    llm.get_chat_model.cache_clear()


def test_get_embeddings_selects_voyage_by_provider_setting(monkeypatch):
    from app.providers import embeddings

    embeddings.get_embeddings.cache_clear()
    monkeypatch.setattr(
        embeddings,
        "get_provider_runtime",
        lambda: _runtime(embedding_provider="voyage", voyage_api_key="x"),
    )

    from langchain_voyageai import VoyageAIEmbeddings

    result = embeddings.get_embeddings()
    assert isinstance(result, VoyageAIEmbeddings)
    embeddings.get_embeddings.cache_clear()


def test_get_embeddings_selects_openai_by_provider_setting(monkeypatch):
    from app.providers import embeddings

    embeddings.get_embeddings.cache_clear()
    monkeypatch.setattr(
        embeddings,
        "get_provider_runtime",
        lambda: _runtime(embedding_provider="openai", openai_api_key="x"),
    )

    from langchain_openai import OpenAIEmbeddings

    result = embeddings.get_embeddings()
    assert isinstance(result, OpenAIEmbeddings)
    embeddings.get_embeddings.cache_clear()
