"""Contract tests for /api/settings/providers. Keys must never appear in responses."""
from app.config import Settings

ENV_ANTHROPIC_KEY = "sk-ant-env-secret-aaaa"
ENV_OPENAI_KEY = "sk-env-secret-bbbbbbbb"
USER_OPENAI_KEY = "sk-user-secret-cccccccc"


def _patch_env(monkeypatch, **overrides):
    values = dict(
        model_provider="anthropic",
        chat_model_name="claude-sonnet-5",
        embedding_provider="openai",
        embedding_model_name="text-embedding-3-large",
        anthropic_api_key=ENV_ANTHROPIC_KEY,
        openai_api_key=ENV_OPENAI_KEY,
        voyage_api_key=None,
    )
    values.update(overrides)
    monkeypatch.setattr(
        "app.providers.runtime.get_settings",
        lambda: Settings(**values),
    )


def _assert_no_secrets(response, *secrets: str) -> None:
    body = response.text
    for secret in secrets:
        assert secret not in body


async def test_get_returns_env_defaults_with_masked_keys(client, monkeypatch):
    _patch_env(monkeypatch)
    response = await client.get("/api/settings/providers")
    assert response.status_code == 200
    body = response.json()
    assert body["chat_provider"] == "anthropic"
    assert body["chat_model_name"] == "claude-sonnet-5"
    assert body["embedding_provider"] == "openai"
    assert body["has_user_overrides"] is False
    assert body["openai_api_key_set"] is True
    assert body["anthropic_api_key_set"] is True
    assert ENV_OPENAI_KEY not in (body["openai_api_key_masked"] or "")
    assert body["sources"]["chat_provider"] == "env"
    chat_ids = [p["id"] for p in body["catalog"]["chat"]]
    embedding_ids = [p["id"] for p in body["catalog"]["embedding"]]
    assert chat_ids == ["openai", "anthropic", "openrouter", "gemini", "sarvam", "bedrock"]
    assert embedding_ids == ["openai", "bedrock"]
    _assert_no_secrets(response, ENV_ANTHROPIC_KEY, ENV_OPENAI_KEY)


async def test_post_put_delete_round_trip(client, fake_session, monkeypatch):
    _patch_env(monkeypatch)

    created = await client.post(
        "/api/settings/providers",
        json={
            "chat_provider": "openai",
            "chat_model_name": "gpt-4o",
            "embedding_provider": "openai",
            "embedding_model_name": "text-embedding-3-small",
            "openai_api_key": USER_OPENAI_KEY,
        },
    )
    assert created.status_code == 201
    body = created.json()
    assert body["chat_provider"] == "openai"
    assert body["chat_model_name"] == "gpt-4o"
    assert body["embedding_model_name"] == "text-embedding-3-small"
    assert body["has_user_overrides"] is True
    assert body["sources"]["chat_provider"] == "user"
    assert body["sources"]["openai_api_key"] == "user"
    _assert_no_secrets(created, USER_OPENAI_KEY, ENV_OPENAI_KEY, ENV_ANTHROPIC_KEY)

    duplicate = await client.post(
        "/api/settings/providers",
        json={
            "chat_provider": "anthropic",
            "chat_model_name": "claude-sonnet-5",
            "embedding_provider": "openai",
            "embedding_model_name": "text-embedding-3-large",
        },
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["error"] == "already_exists"

    updated = await client.put(
        "/api/settings/providers",
        json={"chat_model_name": "gpt-4o-mini"},
    )
    assert updated.status_code == 200
    assert updated.json()["chat_model_name"] == "gpt-4o-mini"
    assert updated.json()["chat_provider"] == "openai"
    assert updated.json()["openai_api_key_set"] is True
    _assert_no_secrets(updated, USER_OPENAI_KEY)

    cleared = await client.put("/api/settings/providers", json={"openai_api_key": None})
    assert cleared.status_code == 200
    assert cleared.json()["sources"]["openai_api_key"] == "env"
    assert cleared.json()["openai_api_key_set"] is True

    deleted = await client.delete("/api/settings/providers")
    assert deleted.status_code == 204

    after = await client.get("/api/settings/providers")
    assert after.status_code == 200
    assert after.json()["chat_provider"] == "anthropic"
    assert after.json()["chat_model_name"] == "claude-sonnet-5"
    assert after.json()["has_user_overrides"] is False
    assert after.json()["sources"]["chat_provider"] == "env"


async def test_put_accepts_openrouter_and_gemini_chat(client, monkeypatch):
    _patch_env(monkeypatch)
    openrouter = await client.put(
        "/api/settings/providers",
        json={
            "chat_provider": "openrouter",
            "chat_model_name": "openai/gpt-4o",
            "openrouter_api_key": "sk-or-user-secret-zzzzzz",
        },
    )
    assert openrouter.status_code == 200
    body = openrouter.json()
    assert body["chat_provider"] == "openrouter"
    assert body["chat_model_name"] == "openai/gpt-4o"
    assert body["openrouter_api_key_set"] is True
    assert "sk-or-user-secret-zzzzzz" not in (body["openrouter_api_key_masked"] or "")
    _assert_no_secrets(openrouter, "sk-or-user-secret-zzzzzz")

    gemini = await client.put(
        "/api/settings/providers",
        json={
            "chat_provider": "gemini",
            "chat_model_name": "gemini-2.5-flash",
            "gemini_api_key": "sk-gem-user-secret-yyyyyy",
        },
    )
    assert gemini.status_code == 200
    assert gemini.json()["chat_provider"] == "gemini"
    assert gemini.json()["gemini_api_key_set"] is True
    _assert_no_secrets(gemini, "sk-gem-user-secret-yyyyyy")


async def test_put_creates_when_missing(client, monkeypatch):
    _patch_env(monkeypatch)
    response = await client.put(
        "/api/settings/providers",
        json={
            "chat_provider": "openai",
            "chat_model_name": "gpt-4o",
            "embedding_provider": "openai",
            "embedding_model_name": "text-embedding-3-large",
        },
    )
    assert response.status_code == 200
    assert response.json()["chat_provider"] == "openai"
    assert response.json()["has_user_overrides"] is True


async def test_put_rejects_chat_only_embeddings(client, monkeypatch):
    _patch_env(monkeypatch)
    for provider in ("anthropic", "openrouter", "gemini"):
        response = await client.put(
            "/api/settings/providers",
            json={"embedding_provider": provider},
        )
        assert response.status_code == 422
        assert response.json()["error"] == "unsupported_embedding_provider"


async def test_put_rejects_unknown_chat_provider(client, monkeypatch):
    _patch_env(monkeypatch)
    response = await client.put(
        "/api/settings/providers",
        json={"chat_provider": "ollama"},
    )
    assert response.status_code == 422
    assert response.json()["error"] == "invalid_provider"


async def test_delete_is_idempotent(client, monkeypatch):
    _patch_env(monkeypatch)
    first = await client.delete("/api/settings/providers")
    second = await client.delete("/api/settings/providers")
    assert first.status_code == 204
    assert second.status_code == 204
