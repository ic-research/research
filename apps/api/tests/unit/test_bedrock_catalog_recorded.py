"""The catalog built from one real account's responses in ap-south-1,
recorded on 2026-10-19 (specs/013-bedrock-models, T006) with the account ID
redacted. Botocore's Stubber validates every recorded response against the
service model, so these also check the hand-built fixtures' assumptions."""

import json
from pathlib import Path

import pytest
from botocore.stub import Stubber

from app.providers import bedrock_catalog
from app.providers.bedrock_catalog import SUBSCRIBE_NOTE, control_client, fetch_catalog

RECORDED = Path(__file__).parents[1] / "fixtures" / "bedrock" / "ap-south-1"
HAND_BUILT = Path(__file__).parents[1] / "fixtures" / "bedrock"
REGION = "ap-south-1"


def _load(path: Path):
    return json.loads(path.read_text())


@pytest.fixture(autouse=True)
def _one_availability_worker(monkeypatch):
    monkeypatch.setattr(bedrock_catalog, "AVAILABILITY_WORKERS", 1)


@pytest.fixture(scope="module")
def recorded():
    return {
        "models": _load(RECORDED / "list_foundation_models.json"),
        "pages": _load(RECORDED / "list_inference_profiles_pages.json"),
        "availability": _load(RECORDED / "model_availability.json"),
    }


@pytest.fixture
def catalog(recorded):
    client = control_client("recorded-responses-key-000000000000", REGION)
    stubber = Stubber(client)
    stubber.add_response("list_foundation_models", recorded["models"], {})
    params = {"typeEquals": "SYSTEM_DEFINED", "maxResults": 1000}
    for page in recorded["pages"]:
        stubber.add_response("list_inference_profiles", page, dict(params))
        if page.get("nextToken"):
            params["nextToken"] = page["nextToken"]
    for model_id in sorted(recorded["availability"]):
        stubber.add_response(
            "get_foundation_model_availability",
            recorded["availability"][model_id],
            {"modelId": model_id},
        )
    stubber.activate()
    result = fetch_catalog("recorded-responses-key-000000000000", REGION, client=client)
    stubber.assert_no_pending_responses()
    return result


def _summaries(recorded) -> dict[str, dict]:
    return {m["modelId"]: m for m in recorded["models"]["modelSummaries"]}


def _profiles(recorded) -> dict[str, dict]:
    return {
        p["inferenceProfileId"]: p
        for page in recorded["pages"]
        for p in page["inferenceProfileSummaries"]
    }


def test_the_region_lists_what_the_live_call_did(catalog):
    # The same counts the Settings endpoint returned live.
    assert len(catalog.chat) == 79
    assert len(catalog.embedding) == 5
    assert catalog.availability_checked


def test_every_entry_can_be_called_as_listed(catalog, recorded):
    summaries = _summaries(recorded)
    profiles = _profiles(recorded)
    for entry in (*catalog.chat, *catalog.embedding):
        summary = summaries[entry.model_id]
        if entry.id == entry.model_id:
            assert "ON_DEMAND" in summary["inferenceTypesSupported"], entry.id
        else:
            profile = profiles[entry.id]
            arns = [m["modelArn"] for m in profile["models"]]
            assert any(arn.endswith("/" + entry.model_id) for arn in arns), entry.id
            assert "ON_DEMAND" not in summary["inferenceTypesSupported"], entry.id


def test_kinds_follow_the_modalities(catalog, recorded):
    summaries = _summaries(recorded)
    for entry in catalog.chat:
        summary = summaries[entry.model_id]
        assert "TEXT" in summary["inputModalities"] and "TEXT" in summary["outputModalities"]
        assert entry.accepts_images == ("IMAGE" in summary["inputModalities"])
    for entry in catalog.embedding:
        assert "EMBEDDING" in summaries[entry.model_id]["outputModalities"]
    # Provisioned-throughput only: its on-demand twin is listed instead.
    assert catalog.find("amazon.titan-embed-image-v1:0") is None
    assert catalog.find("amazon.titan-embed-image-v1") is not None


def test_models_not_subscribed_yet_are_choosable_with_the_note(catalog, recorded):
    not_subscribed = {
        model_id
        for model_id, response in recorded["availability"].items()
        if response["agreementAvailability"]["status"] == "NOT_AVAILABLE"
    }
    # In this account: every Anthropic model, OpenAI's newest, Cohere, TwelveLabs.
    assert len(not_subscribed) == 28
    for response in recorded["availability"].values():
        assert response["authorizationStatus"] == "AUTHORIZED"
        assert response["entitlementAvailability"] == "AVAILABLE"

    entries = [*catalog.chat, *catalog.embedding]
    assert all(entry.available is True for entry in entries)
    noted = [entry for entry in entries if entry.note]
    assert {entry.model_id for entry in noted} == not_subscribed
    assert all(entry.note == SUBSCRIBE_NOTE for entry in noted)
    assert any(entry.provider == "Anthropic" for entry in noted)


def test_profile_labels_name_their_scope(catalog):
    names = {entry.id: entry.name for entry in catalog.chat}
    assert names["in.anthropic.claude-sonnet-5"] == "Claude Sonnet 5 · India cross-region"
    assert names["global.anthropic.claude-sonnet-5"] == "Claude Sonnet 5 · Global cross-region"
    assert names["apac.amazon.nova-pro-v1:0"] == "Nova Pro · APAC cross-region"
    # Every scope in this region has a name, not an upper-cased prefix.
    known = set(bedrock_catalog._PROFILE_SCOPES)
    for entry in catalog.chat:
        if entry.id != entry.model_id:
            assert entry.id.split(".", 1)[0] in known, entry.id


def test_the_hand_built_fixtures_use_real_fields(recorded):
    """The hand-built cases (test_bedrock_catalog.py) mustn't rely on a field
    or value AWS doesn't send."""
    real_summary_fields = set().union(*(m.keys() for m in recorded["models"]["modelSummaries"]))
    for summary in _load(HAND_BUILT / "list_foundation_models.json")["modelSummaries"]:
        assert set(summary) <= real_summary_fields

    real_profile_fields = set().union(*(p.keys() for p in _profiles(recorded).values()))
    for name in ("list_inference_profiles_page_1.json", "list_inference_profiles_page_2.json"):
        for profile in _load(HAND_BUILT / name)["inferenceProfileSummaries"]:
            assert set(profile) <= real_profile_fields

    real_types = {
        t for m in recorded["models"]["modelSummaries"] for t in m["inferenceTypesSupported"]
    }
    # INFERENCE_PROFILE is real, though botocore's enum doesn't list it.
    assert real_types == {"ON_DEMAND", "INFERENCE_PROFILE", "PROVISIONED"}

    real_availability_fields = set().union(*(r.keys() for r in recorded["availability"].values()))
    for response in _load(HAND_BUILT / "model_availability.json").values():
        assert set(response) <= real_availability_fields
