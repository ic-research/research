"""Per-task model choice and the Bedrock connection fields in the provider
runtime (specs/013-bedrock-models, FR-001, FR-004, FR-007)."""

from app.config import Settings
from app.models.provider_settings import ProviderSettings
from app.providers.runtime import (
    PROVIDER_CATALOG,
    TASKS,
    ModelChoice,
    catalog_accepts_images,
    env_runtime,
    merge_runtime,
)


def _env(**values) -> Settings:
    # No .env file: the developer's real keys must not leak into assertions.
    base = dict(
        model_provider="openai",
        chat_model_name="gpt-4o",
        embedding_provider="openai",
        embedding_model_name="text-embedding-3-large",
        openai_api_key="sk-env-openai-aaaaaaaa",
    )
    base.update(values)
    return Settings(_env_file=None, **base)


def _row(**values) -> ProviderSettings:
    return ProviderSettings(id=1, **values)


def test_without_overrides_every_task_runs_the_default():
    runtime = merge_runtime(env_runtime(_env()), None)

    for task in TASKS:
        assert runtime.model_for(task) == ModelChoice("openai", "gpt-4o", accepts_images=True)
        assert runtime.follows_default(task)
    assert runtime.model_for() == runtime.default_choice()


def test_an_override_changes_its_task_only():
    row = _row(
        task_models={
            "writing": {
                "provider": "bedrock",
                "model": "us.anthropic.claude-sonnet-4-5-20250929-v1:0",
                "accepts_images": True,
            }
        }
    )
    runtime = merge_runtime(env_runtime(_env()), row)

    assert runtime.model_for("writing") == ModelChoice(
        "bedrock", "us.anthropic.claude-sonnet-4-5-20250929-v1:0", accepts_images=True
    )
    assert not runtime.follows_default("writing")
    for task in ("chat", "evaluate", "extend"):
        assert runtime.model_for(task) == ModelChoice("openai", "gpt-4o", accepts_images=True)
        assert runtime.follows_default(task)
    assert runtime.has_user_overrides


def test_settings_beat_env_for_the_bedrock_key_and_region():
    env = env_runtime(_env(bedrock_api_key="env-bedrock-key-1111", bedrock_region="us-west-2"))
    assert env.bedrock_api_key == "env-bedrock-key-1111"
    assert env.bedrock_region == "us-west-2"
    assert env.sources["bedrock_api_key"] == "env"

    merged = merge_runtime(env, _row(bedrock_api_key="user-bedrock-key-2222"))
    assert merged.bedrock_api_key == "user-bedrock-key-2222"
    assert merged.sources["bedrock_api_key"] == "user"
    # The region wasn't set in Settings, so .env still supplies it.
    assert merged.bedrock_region == "us-west-2"
    assert merged.sources["bedrock_region"] == "env"

    merged = merge_runtime(env, _row(bedrock_region="  eu-central-1 "))
    assert merged.bedrock_region == "eu-central-1"
    assert merged.bedrock_api_key == "env-bedrock-key-1111"


def test_no_bedrock_configured_anywhere():
    runtime = merge_runtime(env_runtime(_env()), _row())
    assert runtime.bedrock_api_key is None
    assert runtime.bedrock_region is None
    assert runtime.sources["bedrock_api_key"] is None


def test_settings_saved_before_this_feature_behave_as_before():
    # A row from before migration 0016: the new columns are all NULL.
    row = _row(
        chat_provider="anthropic",
        chat_model_name="claude-sonnet-4-5",
        anthropic_api_key="sk-ant-user-bbbbbbbb",
    )
    runtime = merge_runtime(env_runtime(_env()), row)

    for task in TASKS:
        assert runtime.model_for(task) == ModelChoice(
            "anthropic", "claude-sonnet-4-5", accepts_images=True
        )
        assert runtime.follows_default(task)
    assert runtime.task_models == {}


def test_malformed_overrides_fall_back_to_the_default():
    row = _row(
        task_models={
            "chat": {"provider": "openai"},  # no model
            "writing": {"provider": "  ", "model": "gpt-4.1"},
            "evaluate": "gpt-4.1",
            "summarise": {"provider": "openai", "model": "gpt-4.1"},  # not a task
            "extend": {"provider": "openai", "model": "gpt-4.1-mini", "accepts_images": "yes"},
        }
    )
    runtime = merge_runtime(env_runtime(_env()), row)

    assert set(runtime.task_models) == {"extend"}
    # A non-boolean images flag reads as unknown.
    assert runtime.model_for("extend") == ModelChoice("openai", "gpt-4.1-mini", None)
    for task in ("chat", "writing", "evaluate"):
        assert runtime.follows_default(task)


def test_whether_the_default_reads_images():
    # A Bedrock default: the flag saved with it answers.
    row = _row(
        chat_provider="bedrock",
        chat_model_name="amazon.nova-pro-v1:0",
        chat_model_accepts_images=True,
    )
    assert merge_runtime(env_runtime(_env()), row).default_choice().accepts_images is True

    # The flag belongs to the model saved with it: an .env default doesn't
    # inherit it.
    row = _row(chat_model_accepts_images=False)
    env = env_runtime(_env(model_provider="bedrock", chat_model_name="amazon.nova-pro-v1:0"))
    assert merge_runtime(env, row).default_choice().accepts_images is None

    # A curated model: the catalog answers, whatever the stored flag says.
    row = _row(chat_provider="openai", chat_model_name="gpt-4o", chat_model_accepts_images=False)
    assert merge_runtime(env_runtime(_env()), row).default_choice().accepts_images is True

    # A custom model ID on a curated provider: unknown.
    row = _row(chat_provider="openai", chat_model_name="my-fine-tune")
    assert merge_runtime(env_runtime(_env()), row).default_choice().accepts_images is None


def test_the_curated_catalog_says_which_models_read_images():
    assert catalog_accepts_images("openai", "gpt-4o") is True
    assert catalog_accepts_images("gemini", "gemini-2.5-flash") is True
    assert catalog_accepts_images("openrouter", "deepseek/deepseek-chat") is False
    assert catalog_accepts_images("openrouter", "meta-llama/llama-3.3-70b-instruct") is False
    assert catalog_accepts_images("anthropic", "claude-3-5-haiku-latest") is None
    assert catalog_accepts_images("openai", "not-in-the-catalog") is None
    assert catalog_accepts_images("bedrock", "amazon.nova-pro-v1:0") is None

    for provider in PROVIDER_CATALOG["chat"]:
        for model in provider["models"]:
            assert model["images"] == catalog_accepts_images(provider["id"], model["id"])
