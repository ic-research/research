"""Contract tests for per-task models and Test in /api/settings/providers
(specs/013-bedrock-models, FR-004, FR-007, FR-008). Test runs on a stub
model here: no provider is called."""

import asyncio

import pytest
from botocore.exceptions import ClientError

from app.config import Settings

BEDROCK_KEY = "bedrock-user-secret-key-0123456789"
SONNET = "global.anthropic.claude-sonnet-5"


def _patch_env(monkeypatch, **overrides):
    values = dict(
        model_provider="openai",
        chat_model_name="gpt-4o",
        embedding_provider="openai",
        embedding_model_name="text-embedding-3-large",
        openai_api_key="sk-env-openai-aaaaaaaa",
    )
    values.update(overrides)
    monkeypatch.setattr(
        "app.providers.runtime.get_settings", lambda: Settings(_env_file=None, **values)
    )


async def _settings(client) -> dict:
    response = await client.get("/api/settings/providers")
    assert response.status_code == 200
    return response.json()


async def _connect_bedrock(client):
    response = await client.put(
        "/api/settings/providers",
        json={"bedrock_api_key": BEDROCK_KEY, "bedrock_region": "ap-south-1"},
    )
    assert response.status_code == 200, response.text


async def test_without_overrides_every_task_follows_the_default(client, monkeypatch):
    _patch_env(monkeypatch)
    body = await _settings(client)

    assert set(body["tasks"]) == {"chat", "writing", "evaluate", "extend"}
    for task in body["tasks"].values():
        assert task == {
            "provider": "openai",
            "model": "gpt-4o",
            "accepts_images": True,
            "follows_default": True,
        }
    assert body["default_accepts_images"] is True
    bedrock = next(p for p in body["catalog"]["chat"] if p["id"] == "bedrock")
    assert bedrock["live"] is True and bedrock["models"] == []


async def test_overrides_save_per_task_and_clear_back_to_the_default(client, monkeypatch):
    _patch_env(monkeypatch)
    await _connect_bedrock(client)

    response = await client.put(
        "/api/settings/providers",
        json={
            "tasks": {"writing": {"provider": "bedrock", "model": SONNET, "accepts_images": True}}
        },
    )
    assert response.status_code == 200, response.text
    tasks = response.json()["tasks"]
    assert tasks["writing"] == {
        "provider": "bedrock",
        "model": SONNET,
        "accepts_images": True,
        "follows_default": False,
    }
    assert tasks["chat"]["follows_default"] is True

    # The curated catalog answers for its own models, whatever is sent.
    response = await client.put(
        "/api/settings/providers",
        json={
            "tasks": {
                "chat": {"provider": "openai", "model": "gpt-4.1-mini", "accepts_images": False}
            }
        },
    )
    tasks = response.json()["tasks"]
    assert tasks["chat"]["model"] == "gpt-4.1-mini"
    assert tasks["chat"]["accepts_images"] is True
    # Tasks left out keep what they have.
    assert tasks["writing"]["model"] == SONNET

    response = await client.put("/api/settings/providers", json={"tasks": {"writing": None}})
    tasks = response.json()["tasks"]
    assert tasks["writing"] == {
        "provider": "openai",
        "model": "gpt-4o",
        "accepts_images": True,
        "follows_default": True,
    }
    assert tasks["chat"]["follows_default"] is False
    assert BEDROCK_KEY not in response.text


async def test_a_custom_model_id_reads_images_as_unknown(client, monkeypatch):
    _patch_env(monkeypatch)
    response = await client.put(
        "/api/settings/providers",
        json={"tasks": {"extend": {"provider": "openai", "model": "ft:gpt-4o:my-notes"}}},
    )
    assert response.json()["tasks"]["extend"]["accepts_images"] is None


async def test_a_provider_without_a_key_cannot_be_chosen_and_nothing_changes(client, monkeypatch):
    _patch_env(monkeypatch)
    before = await _settings(client)

    for payload, provider in [
        ({"tasks": {"chat": {"provider": "anthropic", "model": "claude-sonnet-4-5"}}}, "Anthropic"),
        ({"tasks": {"writing": {"provider": "bedrock", "model": SONNET}}}, "Bedrock"),
        ({"chat_provider": "gemini", "chat_model_name": "gemini-2.5-flash"}, "Gemini"),
        # Valid changes in the same request aren't kept either.
        (
            {
                "embedding_model_name": "text-embedding-3-small",
                "tasks": {"evaluate": {"provider": "openrouter", "model": "openai/gpt-4o"}},
            },
            "OpenRouter",
        ),
    ]:
        response = await client.put("/api/settings/providers", json=payload)
        assert response.status_code == 422, payload
        assert response.json()["error"] == "provider_not_ready"
        assert provider in response.json()["message"]
        assert await _settings(client) == before


async def test_a_key_sent_with_the_choice_makes_it_ready(client, monkeypatch):
    _patch_env(monkeypatch)
    response = await client.put(
        "/api/settings/providers",
        json={
            "anthropic_api_key": "sk-ant-user-bbbbbbbbbb",
            "tasks": {"chat": {"provider": "anthropic", "model": "claude-sonnet-4-5"}},
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["tasks"]["chat"]["provider"] == "anthropic"


async def test_clearing_a_key_a_task_uses_is_allowed(client, monkeypatch):
    _patch_env(monkeypatch)
    await _connect_bedrock(client)
    await client.put(
        "/api/settings/providers",
        json={"tasks": {"writing": {"provider": "bedrock", "model": SONNET}}},
    )
    response = await client.put("/api/settings/providers", json={"bedrock_api_key": None})
    assert response.status_code == 200
    assert response.json()["providers_ready"]["bedrock"] is False
    # The choice stays; the task fails with a clear message until a key is back.
    assert response.json()["tasks"]["writing"]["model"] == SONNET


@pytest.mark.parametrize(
    "payload, error",
    [
        ({"tasks": {"summarise": {"provider": "openai", "model": "gpt-4o"}}}, "invalid_task"),
        ({"tasks": {"chat": {"provider": "ollama", "model": "llama3"}}}, "invalid_provider"),
        ({"tasks": {"chat": {"provider": "openai", "model": "  "}}}, "invalid_model"),
    ],
)
async def test_bad_task_choices_are_refused(client, monkeypatch, payload, error):
    _patch_env(monkeypatch)
    before = await _settings(client)
    response = await client.put("/api/settings/providers", json=payload)
    assert response.status_code == 422
    assert response.json()["error"] == error
    assert await _settings(client) == before


async def test_a_bedrock_default_carries_its_image_flag(client, monkeypatch):
    _patch_env(monkeypatch)
    response = await client.put(
        "/api/settings/providers",
        json={
            "bedrock_api_key": BEDROCK_KEY,
            "bedrock_region": "ap-south-1",
            "chat_provider": "bedrock",
            "chat_model_name": "apac.amazon.nova-pro-v1:0",
            "chat_model_accepts_images": True,
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["default_accepts_images"] is True
    assert body["tasks"]["chat"]["accepts_images"] is True

    # Another default model without a flag: unknown, not the old model's.
    response = await client.put(
        "/api/settings/providers", json={"chat_model_name": "apac.amazon.nova-micro-v1:0"}
    )
    assert response.json()["default_accepts_images"] is None


async def test_creating_settings_with_an_unready_default_is_refused(client, monkeypatch):
    _patch_env(monkeypatch)
    response = await client.post(
        "/api/settings/providers",
        json={
            "chat_provider": "anthropic",
            "chat_model_name": "claude-sonnet-4-5",
            "embedding_provider": "openai",
            "embedding_model_name": "text-embedding-3-large",
        },
    )
    assert response.status_code == 422
    assert response.json()["error"] == "provider_not_ready"
    assert (await _settings(client))["has_user_overrides"] is False


# --- Test ------------------------------------------------------------------


class _Stub:
    """A chat model that answers the ping, raises, or answers nothing."""

    def __init__(self, behaviour="ok"):
        self.behaviour = behaviour
        self.schema = None
        self.prompt = None

    def with_structured_output(self, schema):
        self.schema = schema
        return self

    async def ainvoke(self, prompt):
        self.prompt = prompt
        if self.behaviour == "ok":
            return self.schema(ok=True)
        if self.behaviour == "none":
            return None
        if self.behaviour == "slow":
            await asyncio.sleep(5)
        raise self.behaviour


def _stub_factory(monkeypatch, stub):
    built = []

    def build(choice):
        built.append(choice)
        return stub

    monkeypatch.setattr("app.api.settings.build_chat_model", build)
    return built


async def test_testing_a_saved_task_runs_its_own_model(client, monkeypatch):
    _patch_env(monkeypatch)
    await _connect_bedrock(client)
    await client.put(
        "/api/settings/providers",
        json={"tasks": {"writing": {"provider": "bedrock", "model": SONNET}}},
    )
    stub = _Stub()
    built = _stub_factory(monkeypatch, stub)

    response = await client.post("/api/settings/providers/test", json={"task": "writing"})

    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is True
    assert body["provider"] == "bedrock" and body["model"] == SONNET
    assert isinstance(body["latency_ms"], int)
    assert body["message"] is None
    assert [(c.provider, c.model) for c in built] == [("bedrock", SONNET)]
    # A structured request, as every task makes.
    assert "ok" in stub.schema.model_fields

    response = await client.post("/api/settings/providers/test", json={})
    assert response.json()["model"] == "gpt-4o"
    assert (built[-1].provider, built[-1].model) == ("openai", "gpt-4o")


async def test_testing_a_choice_not_saved_yet(client, monkeypatch):
    _patch_env(monkeypatch)
    await _connect_bedrock(client)
    built = _stub_factory(monkeypatch, _Stub())

    response = await client.post(
        "/api/settings/providers/test",
        json={"task": "chat", "provider": "bedrock", "model": "apac.amazon.nova-micro-v1:0"},
    )
    assert response.json()["ok"] is True
    assert (built[-1].provider, built[-1].model) == ("bedrock", "apac.amazon.nova-micro-v1:0")
    # Nothing was saved by testing.
    assert (await _settings(client))["tasks"]["chat"]["follows_default"] is True


async def test_a_failed_test_reports_what_the_provider_said(client, monkeypatch):
    _patch_env(monkeypatch)
    await _connect_bedrock(client)
    await client.put(
        "/api/settings/providers",
        json={"tasks": {"writing": {"provider": "bedrock", "model": SONNET}}},
    )
    denied = ClientError(
        {
            "Error": {"Code": "AccessDeniedException", "Message": f"Denied for {BEDROCK_KEY}"},
            "ResponseMetadata": {"HTTPStatusCode": 403},
        },
        "Converse",
    )
    _stub_factory(monkeypatch, _Stub(denied))

    response = await client.post("/api/settings/providers/test", json={"task": "writing"})

    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is False
    assert body["latency_ms"] is None
    assert body["message"].startswith(f"Article writing (Bedrock · {SONNET}): ")
    assert "doesn't have access" in body["message"]
    assert BEDROCK_KEY not in response.text


async def test_a_model_that_skips_the_structured_answer_fails_the_test(client, monkeypatch):
    _patch_env(monkeypatch)
    _stub_factory(monkeypatch, _Stub("none"))
    body = (await client.post("/api/settings/providers/test", json={"task": "evaluate"})).json()
    assert body["ok"] is False
    assert "supports tool use" in body["message"]


async def test_a_test_that_hangs_times_out(client, monkeypatch):
    _patch_env(monkeypatch)
    monkeypatch.setattr("app.api.settings.TEST_TIMEOUT_SECONDS", 0.05)
    _stub_factory(monkeypatch, _Stub("slow"))
    body = (await client.post("/api/settings/providers/test", json={"task": "chat"})).json()
    assert body["ok"] is False
    assert "took too long" in body["message"]


@pytest.mark.parametrize(
    "payload, error",
    [
        ({"task": "summarise"}, "invalid_task"),
        ({"provider": "bedrock"}, "invalid_model"),
        ({"provider": "ollama", "model": "llama3"}, "invalid_provider"),
        ({"provider": "anthropic", "model": "claude-sonnet-4-5"}, "provider_not_ready"),
        ({"provider": "bedrock", "model": SONNET}, "provider_not_ready"),
    ],
)
async def test_tests_that_cannot_run_say_why(client, monkeypatch, payload, error):
    _patch_env(monkeypatch)
    built = _stub_factory(monkeypatch, _Stub())
    response = await client.post("/api/settings/providers/test", json=payload)
    assert response.status_code == 422
    assert response.json()["error"] == error
    assert built == []
