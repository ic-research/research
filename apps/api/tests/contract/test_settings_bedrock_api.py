"""Contract tests for the Bedrock connection in /api/settings/providers
(specs/013-bedrock-models, FR-001, FR-002, FR-003, FR-013). The key never
appears in a response; a failed listing never changes a saved setting."""

from datetime import UTC, datetime

import pytest
from botocore.stub import Stubber

from app.config import Settings
from app.providers import bedrock_catalog
from app.providers.bedrock_catalog import BedrockCatalog, BedrockConnectionError, BedrockModel

USER_KEY = "bedrock-user-secret-key-0123456789"
ENV_KEY = "bedrock-env-secret-key-9876543210"
AWS_MESSAGE = "The security token included in the request is invalid. RequestId abc-123"


def _patch_env(monkeypatch, **overrides):
    values = dict(
        model_provider="openai",
        chat_model_name="gpt-4o",
        embedding_provider="openai",
        embedding_model_name="text-embedding-3-large",
        openai_api_key="sk-env-openai-aaaaaaaa",
    )
    values.update(overrides)
    # No .env file: a real Bedrock key there must not reach these tests.
    monkeypatch.setattr(
        "app.providers.runtime.get_settings", lambda: Settings(_env_file=None, **values)
    )


@pytest.fixture(autouse=True)
def _fresh_catalog_cache():
    bedrock_catalog.clear_cache()
    yield
    bedrock_catalog.clear_cache()


async def _connect(client, key=USER_KEY, region="us-east-1"):
    response = await client.put(
        "/api/settings/providers", json={"bedrock_api_key": key, "bedrock_region": region}
    )
    assert response.status_code == 200, response.text
    return response


async def test_the_key_is_stored_and_only_ever_shown_masked(client, monkeypatch):
    _patch_env(monkeypatch)
    before = (await client.get("/api/settings/providers")).json()
    assert before["bedrock_api_key_set"] is False
    assert before["bedrock_region"] is None
    assert before["providers_ready"]["bedrock"] is False
    assert {"us-east-1", "eu-central-1"} <= set(before["bedrock_regions"])

    response = await _connect(client)
    body = response.json()
    assert body["bedrock_api_key_set"] is True
    assert body["bedrock_api_key_masked"] == "bedr…6789"
    assert body["bedrock_region"] == "us-east-1"
    assert body["sources"]["bedrock_api_key"] == "user"
    assert body["sources"]["bedrock_region"] == "user"
    assert body["providers_ready"]["bedrock"] is True
    assert USER_KEY not in response.text
    assert USER_KEY not in (await client.get("/api/settings/providers")).text


async def test_bedrock_is_ready_only_with_a_key_and_a_region(client, monkeypatch):
    _patch_env(monkeypatch)
    key_only = await client.put("/api/settings/providers", json={"bedrock_api_key": USER_KEY})
    assert key_only.json()["providers_ready"]["bedrock"] is False

    both = await client.put("/api/settings/providers", json={"bedrock_region": "us-west-2"})
    assert both.json()["providers_ready"]["bedrock"] is True

    region_only = await client.put("/api/settings/providers", json={"bedrock_api_key": None})
    assert region_only.json()["bedrock_api_key_set"] is False
    assert region_only.json()["providers_ready"]["bedrock"] is False


async def test_the_key_can_be_kept_replaced_or_cleared(client, monkeypatch):
    _patch_env(monkeypatch, bedrock_api_key=ENV_KEY, bedrock_region="eu-west-1")
    env = (await client.get("/api/settings/providers")).json()
    assert env["sources"]["bedrock_api_key"] == "env"
    assert env["bedrock_region"] == "eu-west-1"

    await _connect(client)
    # "" keeps the saved key.
    kept = await client.put("/api/settings/providers", json={"bedrock_api_key": ""})
    assert kept.json()["sources"]["bedrock_api_key"] == "user"
    assert kept.json()["bedrock_api_key_masked"] == "bedr…6789"

    replaced = await client.put(
        "/api/settings/providers", json={"bedrock_api_key": "bedrock-new-secret-key-55554444"}
    )
    assert replaced.json()["bedrock_api_key_masked"] == "bedr…4444"

    # null clears the override: .env's key and region again.
    cleared = await client.put(
        "/api/settings/providers", json={"bedrock_api_key": None, "bedrock_region": None}
    )
    body = cleared.json()
    assert body["sources"]["bedrock_api_key"] == "env"
    assert body["bedrock_api_key_masked"] == "bedr…3210"
    assert body["bedrock_region"] == "eu-west-1"
    for secret in (USER_KEY, ENV_KEY, "bedrock-new-secret-key-55554444"):
        assert secret not in cleared.text


async def test_a_region_bedrock_does_not_run_in_is_refused(client, monkeypatch):
    _patch_env(monkeypatch)
    await _connect(client, region="us-east-1")

    for region in ("us-north-9", "mars-1"):
        response = await client.put("/api/settings/providers", json={"bedrock_region": region})
        assert response.status_code == 422
        assert response.json()["error"] == "invalid_region"
    assert (await client.get("/api/settings/providers")).json()["bedrock_region"] == "us-east-1"

    created = await client.delete("/api/settings/providers")
    assert created.status_code == 204
    refused = await client.post(
        "/api/settings/providers",
        json={
            "chat_provider": "openai",
            "chat_model_name": "gpt-4o",
            "embedding_provider": "openai",
            "embedding_model_name": "text-embedding-3-large",
            "bedrock_region": "mars-1",
        },
    )
    assert refused.status_code == 422
    assert refused.json()["error"] == "invalid_region"


async def test_listing_needs_a_key_and_a_region(client, monkeypatch):
    _patch_env(monkeypatch)
    response = await client.get("/api/settings/providers/bedrock/models")
    assert response.status_code == 409
    assert response.json()["error"] == "bedrock_not_configured"

    await client.put("/api/settings/providers", json={"bedrock_api_key": USER_KEY})
    response = await client.get("/api/settings/providers/bedrock/models")
    assert response.status_code == 409


def _model(entry_id: str, kind="chat", **values) -> BedrockModel:
    base = dict(
        id=entry_id,
        name=entry_id,
        provider="Amazon",
        kind=kind,
        accepts_images=False,
        legacy=False,
        available=True,
        reason=None,
        model_id=entry_id,
    )
    base.update(values)
    return BedrockModel(**base)


async def test_the_list_is_read_with_the_saved_key_and_region(client, monkeypatch):
    _patch_env(monkeypatch)
    await _connect(client, region="eu-central-1")
    calls = []

    def fake_list(key, region, refresh=False):
        calls.append((key, region, refresh))
        return BedrockCatalog(
            region=region,
            fetched_at=datetime(2026, 10, 19, 12, 0, tzinfo=UTC),
            chat=[
                _model(
                    "eu.anthropic.claude-sonnet-4-5-20250929-v1:0",
                    name="Claude Sonnet 4.5 · EU cross-region",
                    provider="Anthropic",
                    accepts_images=True,
                    model_id="anthropic.claude-sonnet-4-5-20250929-v1:0",
                ),
                _model("mistral.mistral-large-2402-v1:0", available=False, reason="No access."),
            ],
            embedding=[_model("amazon.titan-embed-text-v2:0", kind="embedding")],
            availability_checked=True,
        )

    monkeypatch.setattr("app.api.settings.list_bedrock_models", fake_list)

    response = await client.get("/api/settings/providers/bedrock/models")
    assert response.status_code == 200
    body = response.json()
    assert calls == [(USER_KEY, "eu-central-1", False)]
    assert body["region"] == "eu-central-1"
    assert body["availability_checked"] is True
    assert body["chat"][0] == {
        "id": "eu.anthropic.claude-sonnet-4-5-20250929-v1:0",
        "name": "Claude Sonnet 4.5 · EU cross-region",
        "provider": "Anthropic",
        "accepts_images": True,
        "legacy": False,
        "available": True,
        "reason": None,
        "model_id": "anthropic.claude-sonnet-4-5-20250929-v1:0",
        "note": None,
    }
    assert body["chat"][1]["available"] is False
    assert body["chat"][1]["reason"] == "No access."
    assert [entry["id"] for entry in body["embedding"]] == ["amazon.titan-embed-text-v2:0"]
    assert USER_KEY not in response.text

    await client.get("/api/settings/providers/bedrock/models?refresh=true")
    assert calls[-1] == (USER_KEY, "eu-central-1", True)


@pytest.mark.parametrize(
    "reason, status",
    [
        ("key_refused", 422),
        ("key_expired", 422),
        ("region_unsupported", 422),
        ("network", 502),
        ("unexpected", 502),
    ],
)
async def test_listing_failures_explain_and_change_nothing(client, monkeypatch, reason, status):
    _patch_env(monkeypatch)
    await client.put(
        "/api/settings/providers",
        json={"chat_provider": "openai", "chat_model_name": "gpt-4.1-mini"},
    )
    await _connect(client)
    before = (await client.get("/api/settings/providers")).json()

    def failing(key, region, refresh=False):
        raise BedrockConnectionError(reason, detail="SomeAwsCode")

    monkeypatch.setattr("app.api.settings.list_bedrock_models", failing)
    response = await client.get("/api/settings/providers/bedrock/models")

    assert response.status_code == status
    assert response.json() == {"error": reason, "message": BedrockConnectionError(reason).message}
    assert USER_KEY not in response.text
    assert (await client.get("/api/settings/providers")).json() == before


async def test_a_refused_key_through_the_real_listing(client, monkeypatch):
    """The endpoint, the catalog and botocore's own error, with AWS stubbed."""
    _patch_env(monkeypatch)
    await _connect(client)
    stubbed = bedrock_catalog.control_client(USER_KEY, "us-east-1")
    stubber = Stubber(stubbed)
    stubber.add_client_error(
        "list_foundation_models",
        service_error_code="UnrecognizedClientException",
        service_message=AWS_MESSAGE,
        http_status_code=403,
    )
    stubber.activate()
    monkeypatch.setattr(bedrock_catalog, "control_client", lambda key, region: stubbed)

    response = await client.get("/api/settings/providers/bedrock/models")

    assert response.status_code == 422
    assert response.json()["error"] == "key_refused"
    # AWS's own wording, which can quote request details, isn't passed on.
    assert AWS_MESSAGE not in response.text
    assert USER_KEY not in response.text
    stubber.assert_no_pending_responses()


async def test_curated_models_say_whether_they_read_images(client, monkeypatch):
    _patch_env(monkeypatch)
    body = (await client.get("/api/settings/providers")).json()
    openrouter = next(p for p in body["catalog"]["chat"] if p["id"] == "openrouter")
    flags = {model["id"]: model["images"] for model in openrouter["models"]}
    assert flags["openai/gpt-4o"] is True
    assert flags["deepseek/deepseek-chat"] is False
