"""Verifies constitution Principle III / platform SC-006: swapping the
configured provider is a config-only change — no agent/route code branches on
which provider is active, only these two factories do."""
import pytest

from app.config import Settings


def test_get_chat_model_selects_anthropic_by_provider_setting(monkeypatch):
    from app.providers import llm

    llm.get_chat_model.cache_clear()
    monkeypatch.setattr(
        llm, "get_settings", lambda: Settings(model_provider="anthropic", anthropic_api_key="x")
    )

    from langchain_anthropic import ChatAnthropic

    model = llm.get_chat_model()
    assert isinstance(model, ChatAnthropic)
    llm.get_chat_model.cache_clear()


def test_get_chat_model_selects_openai_by_provider_setting(monkeypatch):
    from app.providers import llm

    llm.get_chat_model.cache_clear()
    monkeypatch.setattr(llm, "get_settings", lambda: Settings(model_provider="openai", openai_api_key="x"))

    from langchain_openai import ChatOpenAI

    model = llm.get_chat_model()
    assert isinstance(model, ChatOpenAI)
    llm.get_chat_model.cache_clear()


def test_get_chat_model_rejects_unknown_provider(monkeypatch):
    from app.providers import llm

    llm.get_chat_model.cache_clear()
    monkeypatch.setattr(llm, "get_settings", lambda: Settings(model_provider="not-a-real-provider"))

    with pytest.raises(ValueError, match="Unsupported MODEL_PROVIDER"):
        llm.get_chat_model()
    llm.get_chat_model.cache_clear()


def test_get_embeddings_selects_voyage_by_provider_setting(monkeypatch):
    from app.providers import embeddings

    embeddings.get_embeddings.cache_clear()
    monkeypatch.setattr(
        embeddings, "get_settings", lambda: Settings(embedding_provider="voyage", voyage_api_key="x")
    )

    from langchain_voyageai import VoyageAIEmbeddings

    result = embeddings.get_embeddings()
    assert isinstance(result, VoyageAIEmbeddings)
    embeddings.get_embeddings.cache_clear()


def test_get_embeddings_selects_openai_by_provider_setting(monkeypatch):
    from app.providers import embeddings

    embeddings.get_embeddings.cache_clear()
    monkeypatch.setattr(
        embeddings, "get_settings", lambda: Settings(embedding_provider="openai", openai_api_key="x")
    )

    from langchain_openai import OpenAIEmbeddings

    result = embeddings.get_embeddings()
    assert isinstance(result, OpenAIEmbeddings)
    embeddings.get_embeddings.cache_clear()
