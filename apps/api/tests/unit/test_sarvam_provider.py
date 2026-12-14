"""Sarvam Token Factory as a chat provider (specs/016-sarvam-models): the
runtime carries its key, the factory builds an OpenAI-compatible client for
it, and its key never reaches a message. Sarvam is never called."""

import pytest
from langchain_openai import ChatOpenAI

from app.config import Settings
from app.models.provider_settings import ProviderSettings
from app.providers import llm
from app.providers.errors import describe_failure, redact
from app.providers.runtime import (
    CHAT_PROVIDERS,
    NO_EMBEDDING_CHAT_PROVIDERS,
    ModelChoice,
    ProviderRuntime,
    env_runtime,
    merge_runtime,
    providers_ready,
    set_provider_runtime,
)

ENV_KEY = "sk_env_sarvam_secret_0123456789abcd"
USER_KEY = "sk_user_sarvam_secret_9876543210wxyz"


def _runtime(**overrides) -> ProviderRuntime:
    values = dict(
        chat_provider="sarvam",
        chat_model_name="glm5.3-flash",
        embedding_provider="openai",
        embedding_model_name="text-embedding-3-large",
        openai_api_key="sk-openai-0000",
        anthropic_api_key=None,
        openrouter_api_key=None,
        gemini_api_key=None,
        voyage_api_key=None,
        sarvam_api_key=USER_KEY,
    )
    values.update(overrides)
    return ProviderRuntime(**values)


@pytest.fixture(autouse=True)
def reset_runtime():
    yield
    set_provider_runtime(None)


# --- Runtime -------------------------------------------------------------------


def test_sarvam_is_a_chat_provider_without_embeddings():
    assert "sarvam" in CHAT_PROVIDERS
    assert "sarvam" in NO_EMBEDDING_CHAT_PROVIDERS


def test_the_key_comes_from_env_and_settings_wins():
    env = env_runtime(Settings(_env_file=None, sarvam_api_key=f" {ENV_KEY} "))
    assert env.sarvam_api_key == ENV_KEY
    assert env.sources["sarvam_api_key"] == "env"
    assert providers_ready(env)["sarvam"] is True

    row = ProviderSettings(id=1, sarvam_api_key=USER_KEY)
    merged = merge_runtime(env, row)
    assert merged.sarvam_api_key == USER_KEY
    assert merged.sources["sarvam_api_key"] == "user"
    assert merged.has_user_overrides is True

    # A blank saved value falls back to .env.
    fallback = merge_runtime(env, ProviderSettings(id=1, sarvam_api_key="  "))
    assert fallback.sarvam_api_key == ENV_KEY
    assert fallback.sources["sarvam_api_key"] == "env"


def test_without_a_key_sarvam_isnt_ready():
    env = env_runtime(Settings(_env_file=None, sarvam_api_key=None))
    assert env.sarvam_api_key is None
    assert env.sources["sarvam_api_key"] is None
    assert providers_ready(env)["sarvam"] is False
    assert providers_ready(merge_runtime(env, ProviderSettings(id=1)))["sarvam"] is False


# --- Factory -------------------------------------------------------------------


def test_the_factory_builds_an_openai_compatible_client_for_sarvam(monkeypatch):
    monkeypatch.setattr(llm, "get_provider_runtime", lambda: _runtime())
    model = llm.build_chat_model(ModelChoice("sarvam", "glm5.3"))

    assert isinstance(model, ChatOpenAI)
    assert model.model_name == "glm5.3"
    assert model.openai_api_base == "https://api.sarvam.ai/v2"
    assert model.openai_api_key.get_secret_value() == USER_KEY
    assert model.max_retries == 2


def test_the_default_task_runs_on_a_sarvam_default(monkeypatch):
    llm.get_chat_model.cache_clear()
    monkeypatch.setattr(llm, "get_provider_runtime", lambda: _runtime())
    try:
        model = llm.get_chat_model()
        assert isinstance(model, ChatOpenAI)
        assert model.model_name == "glm5.3-flash"
    finally:
        llm.get_chat_model.cache_clear()


def test_without_a_key_the_factory_says_where_to_add_it(monkeypatch):
    monkeypatch.setattr(llm, "get_provider_runtime", lambda: _runtime(sarvam_api_key=None))
    with pytest.raises(ValueError) as caught:
        llm.build_chat_model(ModelChoice("sarvam", "glm5.3"))
    assert str(caught.value) == "Sarvam has no API key yet. Add it in Settings."

    set_provider_runtime(_runtime(sarvam_api_key=None))
    assert describe_failure(caught.value, "writing", ModelChoice("sarvam", "glm5.3")) == (
        "Article writing (Sarvam · glm5.3): Sarvam has no API key yet. Add it in Settings."
    )


# --- Keys never shown -------------------------------------------------------------


def test_the_sarvam_key_is_redacted():
    set_provider_runtime(_runtime())
    assert redact(f"Bearer {USER_KEY} refused") == "Bearer •••• refused"

    message = describe_failure(RuntimeError(f"bad key {USER_KEY}"), "chat")
    assert USER_KEY not in message
    assert message == "Chat (Sarvam · glm5.3-flash): bad key ••••"


# --- Failures the researcher can act on (FR-008) ------------------------------


def _sarvam_error(cls, status: int, code: str, message: str):
    """An `openai` error as Sarvam's responses produced on 2026-12-04."""
    import httpx

    request = httpx.Request("POST", "https://api.sarvam.ai/v2/chat/completions")
    response = httpx.Response(status, request=request)
    body = {"message": message, "code": code, "request_id": "20261204_test"}
    return cls(f"Error code: {status} - {body}", response=response, body=body)


def _failure(error, model="glm5.3-flash", provider="sarvam") -> str:
    set_provider_runtime(_runtime())
    return describe_failure(error, "writing", ModelChoice(provider, model))


def test_no_credits_left_says_to_add_credits():
    import openai

    message = _failure(
        _sarvam_error(
            openai.APIStatusError, 402, "insufficient_quota_error", "Insufficient credits"
        )
    )
    assert message == (
        "Article writing (Sarvam · glm5.3-flash): the Sarvam account has run out of credits. "
        "Add credits in the Sarvam dashboard, or choose another provider."
    )
    # The code alone is enough, whatever the status.
    by_code = _failure(
        _sarvam_error(openai.RateLimitError, 429, "insufficient_quota_error", "No quota")
    )
    assert "run out of credits" in by_code


def test_a_model_not_enabled_says_access_is_arranged_with_sarvam():
    import openai

    message = _failure(
        _sarvam_error(
            openai.BadRequestError,
            400,
            "invalid_request_error",
            "This model runs on Provisioned Throughput and is not enabled for your organisation. "
            "To request access, contact us: https://docs.sarvam.ai/api/getting-started/help",
        ),
        model="deepseekv4-pro",
    )
    assert message == (
        "Article writing (Sarvam · deepseekv4-pro): Sarvam hasn't enabled this model for your "
        "account. Models such as DeepSeek V4 Pro and Kimi K3.1 Pro need access arranged with "
        "Sarvam; choose one of the listed models."
    )


def test_the_rate_limit_mentions_a_higher_plan():
    import openai

    message = _failure(
        _sarvam_error(openai.RateLimitError, 429, "rate_limit_exceeded_error", "Too many requests")
    )
    assert message.endswith(
        "the provider is limiting requests right now. Wait a minute and try again, or choose "
        "another model. A higher Sarvam plan raises the limit."
    )


def test_other_sarvam_failures_are_explained_as_for_other_providers():
    import openai

    refused = _failure(
        _sarvam_error(
            openai.PermissionDeniedError,
            403,
            "invalid_api_key_error",
            "Invalid or missing authentication credentials",
        )
    )
    assert refused.endswith("the provider refused the API key. Check it in Settings.")

    unknown = _failure(
        _sarvam_error(openai.NotFoundError, 404, "not_found_error", "Model 'x' not found."),
        model="x",
    )
    assert unknown.endswith("the provider doesn't know this model. Check the model ID in Settings.")

    # Any other bad request passes on what Sarvam said.
    bad = _failure(
        _sarvam_error(
            openai.BadRequestError, 400, "invalid_request_error", "'n' must be at most 1."
        )
    )
    assert "'n' must be at most 1." in bad
    assert "enabled" not in bad


def test_sarvams_causes_are_only_read_for_sarvam():
    import openai

    error = _sarvam_error(openai.APIStatusError, 402, "insufficient_quota_error", "No credits")
    message = _failure(error, model="gpt-4o", provider="openai")
    assert "Sarvam" not in message


def test_each_sign_of_a_model_not_enabled_is_read_alone():
    import openai

    for text in (
        "This model runs on Provisioned Throughput.",
        "Model is not enabled for your organisation.",
    ):
        error = _sarvam_error(openai.BadRequestError, 400, "invalid_request_error", text)
        assert "hasn't enabled this model" in _failure(error, model="kimi-k3.1-pro")

    # Only a refused request says so: a missing model is a different cause.
    missing = _sarvam_error(
        openai.NotFoundError, 404, "not_found_error", "Provisioned Throughput model not found."
    )
    assert "doesn't know this model" in _failure(missing, model="kimi-k3.1-pro")


def test_a_402_is_out_of_credits_whatever_its_code():
    import openai

    error = _sarvam_error(openai.APIStatusError, 402, "payment_required", "Payment required")
    assert "run out of credits" in _failure(error)
