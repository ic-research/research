from app.config import Settings
from app.models.provider_settings import ProviderSettings
from app.providers.runtime import env_runtime, mask_secret, merge_runtime


def test_mask_secret_never_returns_the_raw_value():
    secret = "sk-test-secret-value-1234"
    masked = mask_secret(secret)
    assert masked is not None
    assert secret not in masked
    assert masked.startswith("sk-t")
    assert masked.endswith("1234")
    assert mask_secret(None) is None
    assert mask_secret("short") == "••••"


def test_merge_prefers_user_overrides_and_falls_back_to_env():
    env = env_runtime(
        Settings(
            model_provider="anthropic",
            chat_model_name="claude-sonnet-5",
            embedding_provider="voyage",
            embedding_model_name="voyage-3",
            anthropic_api_key="sk-ant-env-secret-aaaa",
            openai_api_key="sk-env-secret-bbbbbbbb",
            openrouter_api_key="sk-or-env-secret-dddddd",
            gemini_api_key="sk-gem-env-secret-eeeeee",
        )
    )
    row = ProviderSettings(
        id=1,
        chat_provider="openai",
        chat_model_name="gpt-4o",
        embedding_provider=None,
        embedding_model_name=None,
        openai_api_key="sk-user-secret-cccccccc",
        anthropic_api_key=None,
        openrouter_api_key="sk-or-user-secret-ffff",
        gemini_api_key=None,
    )

    merged = merge_runtime(env, row)
    assert merged.chat_provider == "openai"
    assert merged.chat_model_name == "gpt-4o"
    assert merged.embedding_provider == "voyage"
    assert merged.embedding_model_name == "voyage-3"
    assert merged.openai_api_key == "sk-user-secret-cccccccc"
    assert merged.anthropic_api_key == "sk-ant-env-secret-aaaa"
    assert merged.openrouter_api_key == "sk-or-user-secret-ffff"
    assert merged.gemini_api_key == "sk-gem-env-secret-eeeeee"
    assert merged.sources["chat_provider"] == "user"
    assert merged.sources["embedding_provider"] == "env"
    assert merged.sources["openai_api_key"] == "user"
    assert merged.sources["anthropic_api_key"] == "env"
    assert merged.sources["openrouter_api_key"] == "user"
    assert merged.sources["gemini_api_key"] == "env"
    assert merged.has_user_overrides is True


def test_merge_with_no_row_is_env_only():
    env = env_runtime(Settings(model_provider="openai", chat_model_name="gpt-4o"))
    merged = merge_runtime(env, None)
    assert merged is env
    assert merged.has_user_overrides is False
