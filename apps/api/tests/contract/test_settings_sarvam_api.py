"""Contract tests for Sarvam in /api/settings/providers (specs/016-sarvam-models,
User Story 1, FR-001 to FR-004, FR-007, FR-009). Test runs on a stub model:
Sarvam is never called."""

from app.config import Settings
from tests.contract.test_settings_tasks_api import _Stub, _stub_factory

ENV_KEY = "sk_env_sarvam_secret_0123456789abcd"
USER_KEY = "sk_user_sarvam_secret_9876543210wxyz"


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


def _sarvam_entry(body: dict) -> dict:
    return next(p for p in body["catalog"]["chat"] if p["id"] == "sarvam")


async def test_without_a_key_sarvam_is_listed_but_not_ready(client, monkeypatch):
    _patch_env(monkeypatch)
    body = await _settings(client)
    assert body["sarvam_api_key_set"] is False
    assert body["sarvam_api_key_masked"] is None
    assert body["sources"]["sarvam_api_key"] is None
    assert body["providers_ready"]["sarvam"] is False

    entry = _sarvam_entry(body)
    assert entry["label"] == "Sarvam"
    models = {m["id"]: m["images"] for m in entry["models"]}
    assert models == {
        "glm5.3-flash": True,
        "glm5.3": False,
        "gemma4": True,
        "sarvam-105b": False,
        "deepseekv4.1-flash-1017": True,
        "qwen38-27b": True,
    }
    # Chat only: never offered for embeddings.
    assert "sarvam" not in [p["id"] for p in body["catalog"]["embedding"]]


async def test_a_key_from_env_shows_masked_and_makes_sarvam_ready(client, monkeypatch):
    _patch_env(monkeypatch, sarvam_api_key=ENV_KEY)
    response = await client.get("/api/settings/providers")
    body = response.json()
    assert body["sarvam_api_key_set"] is True
    assert body["sarvam_api_key_masked"] == f"{ENV_KEY[:4]}…{ENV_KEY[-4:]}"
    assert body["sources"]["sarvam_api_key"] == "env"
    assert body["providers_ready"]["sarvam"] is True
    assert ENV_KEY not in response.text


async def test_a_key_saved_in_settings_wins_and_reset_returns_to_env(client, monkeypatch):
    _patch_env(monkeypatch, sarvam_api_key=ENV_KEY)
    saved = await client.put(
        "/api/settings/providers",
        json={
            "sarvam_api_key": f"  {USER_KEY}  ",
            "tasks": {"writing": {"provider": "sarvam", "model": "glm5.3"}},
        },
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["sarvam_api_key_masked"] == f"{USER_KEY[:4]}…{USER_KEY[-4:]}"
    assert body["sources"]["sarvam_api_key"] == "user"
    assert body["tasks"]["writing"] == {
        "provider": "sarvam",
        "model": "glm5.3",
        "accepts_images": False,
        "follows_default": False,
    }
    assert USER_KEY not in saved.text and ENV_KEY not in saved.text

    # Blank keeps the saved key; null clears it back to .env.
    kept = await client.put("/api/settings/providers", json={"sarvam_api_key": ""})
    assert kept.json()["sources"]["sarvam_api_key"] == "user"
    cleared = await client.put("/api/settings/providers", json={"sarvam_api_key": None})
    assert cleared.json()["sources"]["sarvam_api_key"] == "env"
    assert cleared.json()["sarvam_api_key_masked"] == f"{ENV_KEY[:4]}…{ENV_KEY[-4:]}"

    await client.put("/api/settings/providers", json={"sarvam_api_key": USER_KEY})
    assert (await client.delete("/api/settings/providers")).status_code == 204
    after = await _settings(client)
    assert after["sources"]["sarvam_api_key"] == "env"
    assert after["tasks"]["writing"]["follows_default"] is True


async def test_sarvam_can_be_the_default_with_a_key_sent_alongside(client, monkeypatch):
    _patch_env(monkeypatch)
    response = await client.put(
        "/api/settings/providers",
        json={
            "chat_provider": "sarvam",
            "chat_model_name": "glm5.3-flash",
            "sarvam_api_key": USER_KEY,
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["chat_provider"], body["chat_model_name"]) == ("sarvam", "glm5.3-flash")
    assert body["default_accepts_images"] is True
    assert body["tasks"]["chat"]["provider"] == "sarvam"
    assert USER_KEY not in response.text


async def test_settings_can_be_created_with_a_sarvam_default(client, monkeypatch):
    _patch_env(monkeypatch)
    created = await client.post(
        "/api/settings/providers",
        json={
            "chat_provider": "sarvam",
            "chat_model_name": "glm5.3",
            "embedding_provider": "openai",
            "embedding_model_name": "text-embedding-3-large",
            "sarvam_api_key": f" {USER_KEY} ",
        },
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["chat_provider"] == "sarvam"
    assert body["sources"]["sarvam_api_key"] == "user"
    assert body["default_accepts_images"] is False
    assert USER_KEY not in created.text


async def test_sarvam_without_a_key_cannot_be_chosen(client, monkeypatch):
    _patch_env(monkeypatch)
    for payload in (
        {"chat_provider": "sarvam", "chat_model_name": "glm5.3-flash"},
        {"tasks": {"chat": {"provider": "sarvam", "model": "glm5.3-flash"}}},
    ):
        response = await client.put("/api/settings/providers", json=payload)
        assert response.status_code == 422
        assert response.json() == {
            "error": "provider_not_ready",
            "message": "Sarvam has no API key yet. Add one under Keys first.",
        }
    body = await _settings(client)
    assert body["chat_provider"] == "openai"
    assert body["tasks"]["chat"]["follows_default"] is True


async def test_a_custom_sarvam_model_reads_images_as_unknown(client, monkeypatch):
    _patch_env(monkeypatch, sarvam_api_key=ENV_KEY)
    response = await client.put(
        "/api/settings/providers",
        json={"tasks": {"extend": {"provider": "sarvam", "model": "kimi-k3.1-pro"}}},
    )
    assert response.json()["tasks"]["extend"]["accepts_images"] is None


async def test_sarvam_is_refused_for_embeddings(client, monkeypatch):
    _patch_env(monkeypatch, sarvam_api_key=ENV_KEY)
    response = await client.put("/api/settings/providers", json={"embedding_provider": "sarvam"})
    assert response.status_code == 422
    assert response.json()["error"] == "unsupported_embedding_provider"


async def test_an_unknown_provider_is_refused_naming_sarvam(client, monkeypatch):
    _patch_env(monkeypatch)
    response = await client.put("/api/settings/providers", json={"chat_provider": "ollama"})
    assert response.status_code == 422
    assert "sarvam" in response.json()["message"]


async def test_testing_a_sarvam_model(client, monkeypatch):
    _patch_env(monkeypatch)
    built = _stub_factory(monkeypatch, _Stub())
    payload = {"task": "chat", "provider": "sarvam", "model": "glm5.3-flash"}

    not_ready = await client.post("/api/settings/providers/test", json=payload)
    assert not_ready.status_code == 422
    assert not_ready.json()["error"] == "provider_not_ready"
    assert built == []

    await client.put("/api/settings/providers", json={"sarvam_api_key": USER_KEY})
    response = await client.post("/api/settings/providers/test", json=payload)
    assert response.json()["ok"] is True
    assert (built[-1].provider, built[-1].model) == ("sarvam", "glm5.3-flash")
