"""Each AI task gets the model chosen for it, and Bedrock models are built the
way a call needs (specs/013-bedrock-models, FR-004, FR-005, FR-006).
Construction only: nothing here calls a provider."""

from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.models.provider_settings import ProviderSettings
from app.providers import llm
from app.providers.embeddings import get_embeddings
from app.providers.runtime import (
    ModelChoice,
    ProviderRuntime,
    refresh_provider_runtime,
    set_provider_runtime,
)

KEY_A = "bedrock-key-a-000000000000000000"
KEY_B = "bedrock-key-b-111111111111111111"


def _runtime(**overrides) -> ProviderRuntime:
    values = dict(
        chat_provider="openai",
        chat_model_name="gpt-4o",
        embedding_provider="openai",
        embedding_model_name="text-embedding-3-large",
        openai_api_key="sk-openai-test-aaaaaaaa",
        anthropic_api_key=None,
        openrouter_api_key=None,
        gemini_api_key=None,
        voyage_api_key=None,
        bedrock_api_key=KEY_A,
        bedrock_region="ap-south-1",
    )
    values.update(overrides)
    return ProviderRuntime(**values)


# --- Each agent asks for its own task ------------------------------------


def _structured(response):
    model = MagicMock()
    model.with_structured_output.return_value.ainvoke = AsyncMock(return_value=response)
    return model


async def test_the_explainer_runs_on_the_chat_model():
    from app.agents.explainer.graph import generate_node

    response = MagicMock(answer="An explanation.", cited_indices=[1])
    with patch(
        "app.agents.explainer.graph.get_chat_model", return_value=_structured(response)
    ) as factory:
        await generate_node(
            {
                "document_id": "doc-1",
                "question": "What is this?",
                "selected_text": None,
                "images": [],
                "retrieved_chunks": [{"id": "c1", "text": "A passage.", "source_locator": "p.1"}],
                "answer": None,
                "cited_indices": [],
                "cited_chunk_ids": [],
                "status": "pending",
                "error": None,
            }
        )
    factory.assert_called_once_with("chat")


async def test_the_article_writer_runs_on_the_writing_model():
    from app.agents.article_writer.graph import (
        _GenerateResponse,
        _SectionOutput,
        generate_node,
        revise_section_node,
    )

    generated = _GenerateResponse(title="T", sections=[_SectionOutput(heading="H", content="C")])
    with patch(
        "app.agents.article_writer.graph.get_chat_model", return_value=_structured(generated)
    ) as factory:
        await generate_node(
            {
                "notes_content": "n",
                "title": None,
                "sections": None,
                "status": "pending",
                "error": None,
            }
        )
    factory.assert_called_once_with("writing")

    revised = _SectionOutput(heading="H", content="Better.")
    with patch(
        "app.agents.article_writer.graph.get_chat_model", return_value=_structured(revised)
    ) as factory:
        await revise_section_node(
            {
                "notes_content": "n",
                "article_title": "T",
                "article_sections": [{"heading": "H", "content": "C"}],
                "section_index": 0,
                "instruction": None,
                "section": None,
                "status": "pending",
                "error": None,
            }
        )
    factory.assert_called_once_with("writing")


async def test_the_evaluator_runs_on_the_evaluate_model():
    from app.agents.article_evaluator.graph import _EvaluateResponse, evaluate_node

    report = _EvaluateResponse(coverage_gaps=[], unsupported_claims=[], overall_assessment="Fine.")
    with patch(
        "app.agents.article_evaluator.graph.get_chat_model", return_value=_structured(report)
    ) as factory:
        await evaluate_node(
            {
                "notes_content": "n",
                "article_title": "T",
                "article_sections": [{"heading": "H", "content": "C"}],
                "coverage_gaps": None,
                "unsupported_claims": None,
                "overall_assessment": None,
                "status": "pending",
                "error": None,
            }
        )
    factory.assert_called_once_with("evaluate")


async def test_the_extender_runs_on_the_extend_model():
    from app.agents.note_extender.graph import generate_node

    model = MagicMock()
    model.ainvoke = AsyncMock(return_value=MagicMock(content="More."))
    with patch("app.agents.note_extender.graph.get_chat_model", return_value=model) as factory:
        await generate_node(
            {
                "note_id": "n1",
                "selected_passage": "A passage.",
                "surrounding_context": "A passage.",
                "suggestion": None,
                "status": "pending",
                "error": None,
            }
        )
    factory.assert_called_once_with("extend")


# --- The factory builds each task's model ----------------------------------


def test_each_task_gets_its_own_model(monkeypatch):
    from langchain_aws import ChatBedrockConverse
    from langchain_openai import ChatOpenAI

    runtime = _runtime(
        task_models={"writing": ModelChoice("bedrock", "global.anthropic.claude-sonnet-5", True)}
    )
    monkeypatch.setattr(llm, "get_provider_runtime", lambda: runtime)
    llm.get_chat_model.cache_clear()

    writing = llm.get_chat_model("writing")
    assert isinstance(writing, ChatBedrockConverse)
    assert writing.model_id == "global.anthropic.claude-sonnet-5"
    for task in ("chat", "evaluate", "extend", "default"):
        model = llm.get_chat_model(task)
        assert isinstance(model, ChatOpenAI), task
        assert model.model_name == "gpt-4o"
    # Built once per task until settings change.
    assert llm.get_chat_model("writing") is writing
    llm.get_chat_model.cache_clear()


def test_a_settings_change_reaches_the_next_call():
    set_provider_runtime(
        _runtime(chat_provider="bedrock", chat_model_name="apac.amazon.nova-pro-v1:0")
    )
    first = llm.get_chat_model("chat")
    assert first.bedrock_api_key.get_secret_value() == KEY_A

    set_provider_runtime(
        _runtime(
            chat_provider="bedrock",
            chat_model_name="apac.amazon.nova-pro-v1:0",
            bedrock_api_key=KEY_B,
        )
    )
    second = llm.get_chat_model("chat")
    assert second is not first
    assert second.bedrock_api_key.get_secret_value() == KEY_B


class _RowSession:
    """The one call refresh_provider_runtime makes, as the worker's session."""

    def __init__(self, row):
        self.row = row

    async def get(self, model, key):
        return self.row


async def test_the_workers_refresh_picks_up_a_new_key(monkeypatch):
    from app.config import Settings

    monkeypatch.setattr(
        "app.providers.runtime.get_settings",
        lambda: Settings(_env_file=None, model_provider="openai", openai_api_key="sk-x-aaaaaaaa"),
    )
    row = ProviderSettings(
        id=1,
        chat_provider="bedrock",
        chat_model_name="apac.amazon.nova-pro-v1:0",
        bedrock_api_key=KEY_A,
        bedrock_region="ap-south-1",
    )
    await refresh_provider_runtime(_RowSession(row))
    assert llm.get_chat_model("chat").bedrock_api_key.get_secret_value() == KEY_A

    # Settings saved by the API process; the worker refreshes before its next job.
    row.bedrock_api_key = KEY_B
    await refresh_provider_runtime(_RowSession(row))
    assert llm.get_chat_model("chat").bedrock_api_key.get_secret_value() == KEY_B


# --- How a Bedrock model is built -----------------------------------------


def _bedrock(model: str, **runtime):
    set_provider_runtime(_runtime(chat_provider="bedrock", chat_model_name=model, **runtime))
    return llm.get_chat_model()


def test_a_bedrock_model_calls_the_id_chosen_with_the_key_and_region():
    chat = _bedrock("global.anthropic.claude-sonnet-5")

    assert chat.model_id == "global.anthropic.claude-sonnet-5"
    assert chat.region_name == "ap-south-1"
    assert chat.client.meta.region_name == "ap-south-1"
    assert chat.client.meta.config.auth_scheme_preference == "httpBearerAuth"
    config = chat.client.meta.config
    assert config.retries == {"mode": "adaptive", "total_max_attempts": llm.BEDROCK_MAX_ATTEMPTS}
    assert config.read_timeout == llm.BEDROCK_READ_TIMEOUT


@pytest.mark.parametrize(
    "model, maker",
    [
        ("in.openai.gpt-5.6-luna", "openai"),
        ("global.openai.gpt-5.5", "openai"),
        ("apac.amazon.nova-pro-v1:0", "amazon"),
        ("mistral.mistral-large-3-675b-instruct", "mistral"),
    ],
)
def test_a_profile_is_read_as_the_model_behind_it(model, maker):
    # langchain-aws can't read the maker from an `in.` profile ID, and matches
    # tool-calling support on the foundation model's ID: without the base
    # model these lose forced tool calling, which structured answers rely on.
    chat = _bedrock(model)
    assert chat.provider == maker
    assert chat.model_id == model
    if maker in ("openai", "amazon"):
        assert "tool" in chat.supports_tool_choice_values


def test_the_output_limit_is_the_models_own_up_to_a_cap():
    assert _bedrock("global.anthropic.claude-sonnet-5").max_tokens == llm.BEDROCK_MAX_OUTPUT_TOKENS
    assert _bedrock("apac.amazon.nova-pro-v1:0").max_tokens == 10000
    # Unknown limit: Bedrock's own default, rather than a number it might refuse.
    assert _bedrock("meta.llama3-8b-instruct-v1:0").max_tokens is None


def test_bedrock_without_a_key_or_region_says_so():
    for missing in ({"bedrock_api_key": None}, {"bedrock_region": None}):
        with pytest.raises(ValueError, match="Bedrock needs an API key and a region"):
            _bedrock("apac.amazon.nova-pro-v1:0", **missing)
        llm.get_chat_model.cache_clear()


def test_build_chat_model_builds_an_unsaved_choice():
    from langchain_aws import ChatBedrockConverse

    set_provider_runtime(_runtime())
    model = llm.build_chat_model(ModelChoice("bedrock", "apac.amazon.nova-micro-v1:0"))
    assert isinstance(model, ChatBedrockConverse)
    assert model.model_id == "apac.amazon.nova-micro-v1:0"


def test_bedrock_embeddings_use_a_keyed_client():
    from langchain_aws import BedrockEmbeddings

    for model, maker in [
        ("amazon.titan-embed-text-v2:0", "amazon"),
        ("global.cohere.embed-v4:0", "cohere"),
    ]:
        set_provider_runtime(_runtime(embedding_provider="bedrock", embedding_model_name=model))
        embeddings = get_embeddings()
        assert isinstance(embeddings, BedrockEmbeddings)
        assert embeddings.model_id == model
        assert embeddings.provider == maker
        assert embeddings.client.meta.region_name == "ap-south-1"
        assert embeddings.client.meta.config.auth_scheme_preference == "httpBearerAuth"


def test_bedrock_embeddings_without_a_key_say_so():
    set_provider_runtime(
        _runtime(
            embedding_provider="bedrock",
            embedding_model_name="amazon.titan-embed-text-v2:0",
            bedrock_api_key=None,
        )
    )
    with pytest.raises(ValueError, match="Bedrock needs an API key and a region"):
        get_embeddings()
