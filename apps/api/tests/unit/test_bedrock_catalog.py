"""The live Bedrock model list (specs/013-bedrock-models, FR-002, FR-003),
against recorded response shapes through botocore's Stubber: no AWS call."""

import copy
import json
from pathlib import Path

import pytest
from botocore.exceptions import EndpointConnectionError
from botocore.stub import Stubber

from app.providers import bedrock_catalog
from app.providers.bedrock_catalog import (
    BedrockCatalog,
    BedrockConnectionError,
    classify_error,
    control_client,
    fetch_catalog,
    list_bedrock_models,
)

FIXTURES = Path(__file__).parents[1] / "fixtures" / "bedrock"
KEY = "bedrock-api-key-for-tests-0000000000"
REGION = "us-east-1"


def _load(name: str):
    return json.loads((FIXTURES / name).read_text())


@pytest.fixture(autouse=True)
def _one_availability_worker(monkeypatch):
    # The Stubber answers calls in the order it was given them: check
    # availability one model at a time so each gets its own response.
    monkeypatch.setattr(bedrock_catalog, "AVAILABILITY_WORKERS", 1)
    bedrock_catalog.clear_cache()
    yield
    bedrock_catalog.clear_cache()


def _stubbed(
    models=None,
    availability_error: str | None = None,
    failing_model: str | None = None,
):
    client = control_client(KEY, REGION)
    stubber = Stubber(client)
    models = models or _load("list_foundation_models.json")
    stubber.add_response("list_foundation_models", models, {})
    stubber.add_response(
        "list_inference_profiles",
        _load("list_inference_profiles_page_1.json"),
        {"typeEquals": "SYSTEM_DEFINED", "maxResults": 1000},
    )
    stubber.add_response(
        "list_inference_profiles",
        _load("list_inference_profiles_page_2.json"),
        {"typeEquals": "SYSTEM_DEFINED", "maxResults": 1000, "nextToken": "page-2"},
    )
    availability = _load("model_availability.json")
    candidates = sorted(
        m["modelId"] for m in models["modelSummaries"] if bedrock_catalog._kind(m) is not None
    )
    if availability_error:
        stubber.add_client_error(
            "get_foundation_model_availability",
            service_error_code=availability_error,
            http_status_code=403,
            expected_params={"modelId": candidates[0]},
        )
    else:
        for model_id in candidates:
            if model_id == failing_model:
                stubber.add_client_error(
                    "get_foundation_model_availability",
                    service_error_code="ValidationException",
                    http_status_code=400,
                    expected_params={"modelId": model_id},
                )
            else:
                stubber.add_response(
                    "get_foundation_model_availability",
                    availability[model_id],
                    {"modelId": model_id},
                )
    stubber.activate()
    return client, stubber


def _ids(entries) -> list[str]:
    return [entry.id for entry in entries]


def test_chat_and_embedding_models_are_what_a_task_can_call():
    client, stubber = _stubbed()
    catalog = fetch_catalog(KEY, REGION, client=client)
    stubber.assert_no_pending_responses()

    assert catalog.region == REGION
    assert catalog.availability_checked
    assert _ids(catalog.chat) == [
        # Sorted by maker, then a maker's current models before legacy ones.
        "amazon.nova-micro-v1:0",
        "amazon.nova-pro-v1:0",
        "global.anthropic.claude-sonnet-4-5-20250929-v1:0",
        "us.anthropic.claude-sonnet-4-5-20250929-v1:0",
        "anthropic.claude-3-haiku-20240307-v1:0",
        "us.deepseek.r1-v1:0",
        "us.meta.llama3-3-70b-instruct-v1:0",
        "mistral.mistral-large-2402-v1:0",
    ]
    assert _ids(catalog.embedding) == ["amazon.titan-embed-text-v2:0", "cohere.embed-english-v3"]


def test_models_only_offered_through_profiles_are_listed_under_each_profile():
    client, _ = _stubbed()
    catalog = fetch_catalog(KEY, REGION, client=client)

    us = catalog.find("us.anthropic.claude-sonnet-4-5-20250929-v1:0")
    world = catalog.find("global.anthropic.claude-sonnet-4-5-20250929-v1:0")
    assert us.name == "Claude Sonnet 4.5 · US cross-region"
    assert world.name == "Claude Sonnet 4.5 · Global cross-region"
    for entry in (us, world):
        assert entry.model_id == "anthropic.claude-sonnet-4-5-20250929-v1:0"
        assert entry.provider == "Anthropic"
    # Not callable under its own ID, so it isn't listed under it.
    assert catalog.find("anthropic.claude-sonnet-4-5-20250929-v1:0") is None
    # Callable on demand: listed under its own ID only, even with a profile.
    assert catalog.find("amazon.nova-pro-v1:0").name == "Nova Pro"
    assert catalog.find("us.amazon.nova-pro-v1:0") is None


def test_models_no_task_can_use_are_left_out():
    client, _ = _stubbed()
    catalog = fetch_catalog(KEY, REGION, client=client)

    for model_id in (
        "amazon.nova-canvas-v1:0",  # makes images
        "stability.sd3-5-large-v1:0",  # makes images
        "amazon.nova-sonic-v1:0",  # speech in
        "anthropic.claude-3-sonnet-20240229-v1:0:28k",  # provisioned throughput only
    ):
        assert catalog.find(model_id) is None, model_id


def test_entries_say_what_they_read_and_whether_they_are_legacy():
    client, _ = _stubbed()
    catalog = fetch_catalog(KEY, REGION, client=client)

    assert catalog.find("amazon.nova-pro-v1:0").accepts_images is True
    assert catalog.find("us.anthropic.claude-sonnet-4-5-20250929-v1:0").accepts_images is True
    assert catalog.find("amazon.nova-micro-v1:0").accepts_images is False
    assert catalog.find("anthropic.claude-3-haiku-20240307-v1:0").legacy is True
    assert catalog.find("amazon.nova-micro-v1:0").legacy is False
    assert catalog.find("amazon.titan-embed-text-v2:0").kind == "embedding"


def test_models_the_account_cannot_use_say_why():
    client, _ = _stubbed()
    catalog = fetch_catalog(KEY, REGION, client=client)

    assert catalog.find("amazon.nova-micro-v1:0").available is True
    assert catalog.find("amazon.nova-micro-v1:0").reason is None
    unavailable = {
        "us.deepseek.r1-v1:0": "couldn't subscribe",
        "mistral.mistral-large-2402-v1:0": "permissions",
        "cohere.embed-english-v3": "Request access",
    }
    for model_id, words in unavailable.items():
        entry = catalog.find(model_id)
        assert entry.available is False, model_id
        assert words in entry.reason, model_id
        assert entry.note is None


def test_models_not_subscribed_yet_can_be_chosen_with_a_note():
    # AWS reports Marketplace models nobody has called yet as agreement
    # NOT_AVAILABLE while authorized and entitled (seen in T006): the first
    # call subscribes the account, so they're choosable, with a note.
    client, _ = _stubbed()
    catalog = fetch_catalog(KEY, REGION, client=client)

    for model_id in (
        "us.anthropic.claude-sonnet-4-5-20250929-v1:0",
        "global.anthropic.claude-sonnet-4-5-20250929-v1:0",
    ):
        entry = catalog.find(model_id)
        assert entry.available is True
        assert entry.reason is None
        assert entry.note == bedrock_catalog.SUBSCRIBE_NOTE
    assert catalog.find("amazon.nova-micro-v1:0").note is None


def test_availability_reasons():
    ok = {
        "agreementAvailability": {"status": "AVAILABLE"},
        "authorizationStatus": "AUTHORIZED",
        "entitlementAvailability": "AVAILABLE",
        "regionAvailability": "AVAILABLE",
    }
    assert bedrock_catalog.availability_of(ok) == (True, None, None)
    for change, words in [
        ({"regionAvailability": "NOT_AVAILABLE"}, "region"),
        ({"authorizationStatus": "NOT_AUTHORIZED"}, "permissions"),
        ({"entitlementAvailability": "NOT_AVAILABLE"}, "Request access"),
        ({"agreementAvailability": {"status": "ERROR"}}, "couldn't subscribe"),
    ]:
        available, reason, note = bedrock_catalog.availability_of({**ok, **change})
        assert available is False
        assert words in reason
        assert note is None
    # A missing agreement or one being finalised still lets the model be called.
    for status, words in [("NOT_AVAILABLE", "first call subscribes"), ("PENDING", "finalised")]:
        available, reason, note = bedrock_catalog.availability_of(
            {**ok, "agreementAvailability": {"status": status}}
        )
        assert available is True
        assert reason is None
        assert words in note
    # A real block outranks a missing agreement.
    assert (
        bedrock_catalog.availability_of(
            {
                **ok,
                "authorizationStatus": "NOT_AUTHORIZED",
                "agreementAvailability": {"status": "NOT_AVAILABLE"},
            }
        )[0]
        is False
    )


def test_a_key_that_cannot_check_access_lists_models_as_unknown():
    client, stubber = _stubbed(availability_error="AccessDeniedException")
    catalog = fetch_catalog(KEY, REGION, client=client)
    stubber.assert_no_pending_responses()

    assert not catalog.availability_checked
    assert catalog.chat and catalog.embedding
    for entry in (*catalog.chat, *catalog.embedding):
        assert entry.available is None
        assert entry.reason is None


def test_one_model_failing_its_check_leaves_only_that_one_unknown():
    client, _ = _stubbed(failing_model="amazon.nova-micro-v1:0")
    catalog = fetch_catalog(KEY, REGION, client=client)

    assert catalog.availability_checked
    assert catalog.find("amazon.nova-micro-v1:0").available is None
    assert catalog.find("amazon.nova-pro-v1:0").available is True


def _list_error(code: str, status: int, message: str = "") -> BedrockConnectionError:
    client = control_client(KEY, REGION)
    stubber = Stubber(client)
    stubber.add_client_error(
        "list_foundation_models",
        service_error_code=code,
        service_message=message,
        http_status_code=status,
    )
    stubber.activate()
    with pytest.raises(BedrockConnectionError) as caught:
        fetch_catalog(KEY, REGION, client=client)
    return caught.value


@pytest.mark.parametrize(
    "code, status, message, reason",
    [
        (
            "UnrecognizedClientException",
            403,
            "The security token included is invalid.",
            "key_refused",
        ),
        ("AccessDeniedException", 403, "Not authorized.", "key_refused"),
        ("ExpiredTokenException", 403, "", "key_expired"),
        ("AccessDeniedException", 403, "Bearer token has expired.", "key_expired"),
        ("ThrottlingException", 429, "Rate exceeded.", "unexpected"),
        ("InternalServerException", 500, "", "unexpected"),
    ],
)
def test_listing_failures_say_what_went_wrong(code, status, message, reason):
    error = _list_error(code, status, message)
    assert error.reason == reason
    assert KEY not in error.message


def test_an_unreachable_endpoint_is_a_network_problem():
    error = classify_error(
        EndpointConnectionError(endpoint_url="https://bedrock.us-east-1.amazonaws.com")
    )
    assert error.reason == "network"


def test_a_region_without_bedrock_is_refused_before_calling_aws():
    class NoCalls:
        def __getattr__(self, name):
            raise AssertionError(f"called AWS: {name}")

    for region in ("us-north-9", "", "mars-1"):
        with pytest.raises(BedrockConnectionError) as caught:
            fetch_catalog(KEY, region, client=NoCalls())
        assert caught.value.reason == "region_unsupported"


def test_bedrock_regions_come_from_the_sdk():
    regions = bedrock_catalog.bedrock_regions()
    assert {"us-east-1", "us-west-2", "eu-central-1", "ap-northeast-1"} <= set(regions)


# --- Cache ---------------------------------------------------------------


def _catalog(region: str = REGION) -> BedrockCatalog:
    from datetime import UTC, datetime

    return BedrockCatalog(
        region=region,
        fetched_at=datetime.now(UTC),
        chat=[],
        embedding=[],
        availability_checked=True,
    )


class _Clock:
    def __init__(self):
        self.value = 1000.0

    def __call__(self):
        return self.value


def test_the_list_is_cached_per_key_and_region():
    calls: list[tuple[str, str]] = []
    clock = _Clock()

    def fetch(key, region):
        calls.append((key, region))
        return _catalog(region)

    first = list_bedrock_models(KEY, REGION, fetch=fetch, now=clock)
    clock.value += bedrock_catalog.CACHE_SECONDS - 1
    assert list_bedrock_models(KEY, REGION, fetch=fetch, now=clock) is first
    assert len(calls) == 1

    # Another region, or another key, is another list.
    list_bedrock_models(KEY, "us-west-2", fetch=fetch, now=clock)
    list_bedrock_models("another-bedrock-key-11111111", REGION, fetch=fetch, now=clock)
    assert len(calls) == 3

    # Refresh, or an old entry, fetches again.
    list_bedrock_models(KEY, REGION, refresh=True, fetch=fetch, now=clock)
    assert len(calls) == 4
    clock.value += bedrock_catalog.CACHE_SECONDS
    list_bedrock_models(KEY, REGION, fetch=fetch, now=clock)
    assert len(calls) == 5


def test_failures_are_not_cached_and_the_key_is_not_kept():
    attempts = []

    def failing(key, region):
        attempts.append(1)
        raise BedrockConnectionError("network")

    for _ in range(2):
        with pytest.raises(BedrockConnectionError):
            list_bedrock_models(KEY, REGION, fetch=failing)
    assert len(attempts) == 2

    list_bedrock_models(KEY, REGION, fetch=lambda key, region: _catalog())
    assert all(KEY not in part for cached in bedrock_catalog._cache for part in cached)
    assert bedrock_catalog.cached_catalog(KEY, REGION) is not None
    assert bedrock_catalog.cached_catalog(KEY, "us-west-2") is None


def test_entries_serialise_for_the_api():
    client, _ = _stubbed()
    entry = fetch_catalog(KEY, REGION, client=client).find("us.meta.llama3-3-70b-instruct-v1:0")
    assert entry.as_dict() == {
        "id": "us.meta.llama3-3-70b-instruct-v1:0",
        "name": "Llama 3.3 70B Instruct · US cross-region",
        "provider": "Meta",
        "accepts_images": False,
        "legacy": False,
        "available": True,
        "reason": None,
        "model_id": "meta.llama3-3-70b-instruct-v1:0",
        "note": None,
    }


def test_a_profile_listed_twice_for_one_model_gives_one_entry():
    models = _load("list_foundation_models.json")
    profiles = _load("list_inference_profiles_page_1.json")["inferenceProfileSummaries"]
    duplicated = profiles + [copy.deepcopy(profiles[0])]
    chat, _ = bedrock_catalog.build_entries(models["modelSummaries"], duplicated, {})
    assert _ids(chat).count("us.anthropic.claude-sonnet-4-5-20250929-v1:0") == 1


def test_stubbed_calls_use_the_bearer_key():
    client = control_client(KEY, REGION)
    assert client.meta.config.auth_scheme_preference == "httpBearerAuth"
    assert client.meta.region_name == REGION
