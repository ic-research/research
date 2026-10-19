"""The Bedrock models a region offers, read live from the researcher's own
account (specs/013-bedrock-models, FR-002, FR-003).

Three control-plane calls, all free: ListFoundationModels, ListInferenceProfiles
(system-defined, paginated) and GetFoundationModelAvailability for each
candidate. Entries are what a task can actually call: a model with on-demand
inference under its own ID, and a model offered only through cross-region
inference profiles under each profile's ID (scenario 1.2). The list is cached
in memory for a few minutes; it's never the record of what's saved.
"""

from __future__ import annotations

import hashlib
import logging
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import lru_cache
from typing import Any, Literal

logger = logging.getLogger("ic_research.providers.bedrock")

CACHE_SECONDS = 600
AVAILABILITY_WORKERS = 8

Reason = Literal["key_refused", "key_expired", "region_unsupported", "network", "unexpected"]

# Cross-region profile ID prefixes, as the label names their scope.
_PROFILE_SCOPES = {
    "us": "US",
    "eu": "EU",
    "apac": "APAC",
    "global": "Global",
    "us-gov": "US GovCloud",
    "jp": "Japan",
    "au": "Australia",
    "ca": "Canada",
    "in": "India",
    "amer": "Americas",
    "sa": "South America",
}


def foundation_model_id(model: str) -> str:
    """The foundation model behind a cross-region profile ID; a model ID as is.
    langchain-aws reads the maker and the model's abilities (tool calling, its
    output limit) from this, and its own prefix list lacks `in` (India)."""
    prefix, _, rest = model.partition(".")
    return rest if prefix in _PROFILE_SCOPES and rest else model


def model_maker(model: str) -> str:
    return foundation_model_id(model).split(".", 1)[0]

# The first call to a model sold through AWS Marketplace subscribes the account
# to its provider's terms (T006: AWS reports these as agreement NOT_AVAILABLE
# while authorized and entitled). Choosable, but the researcher should know,
# and it isn't a promise: in T015 such a model was still refused as "not
# available for this account", which only a call shows.
SUBSCRIBE_NOTE = (
    "Not subscribed yet: the first call tries to subscribe this AWS account to "
    "the provider's terms through AWS Marketplace, which needs Marketplace "
    "permissions. Some accounts can't use a model until AWS enables it, so use "
    "Test to check before relying on it."
)

# (available, why not, something to know first); None when unknown.
Access = tuple[bool, str | None, str | None]

_REASON_MESSAGES: dict[Reason, str] = {
    "key_refused": "AWS refused this Bedrock API key.",
    "key_expired": "This Bedrock API key has expired. Create a new one and paste it here.",
    "region_unsupported": "Bedrock isn't available in this region. Choose another region.",
    "network": "Couldn't reach AWS. Check the network connection and try again.",
    "unexpected": "AWS returned an unexpected error while listing models.",
}


@dataclass(frozen=True)
class BedrockModel:
    # What a task calls: a model ID, or a cross-region inference profile ID.
    id: str
    name: str
    # Who makes the model (Anthropic, Amazon, Meta, ...).
    provider: str
    kind: Literal["chat", "embedding"]
    accepts_images: bool
    legacy: bool
    # None when the account's access couldn't be checked.
    available: bool | None
    reason: str | None
    # The foundation model behind a profile; the same as `id` otherwise.
    model_id: str
    # Something to know before choosing an available model.
    note: str | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "provider": self.provider,
            "accepts_images": self.accepts_images,
            "legacy": self.legacy,
            "available": self.available,
            "reason": self.reason,
            "model_id": self.model_id,
            "note": self.note,
        }


@dataclass(frozen=True)
class BedrockCatalog:
    region: str
    fetched_at: datetime
    chat: list[BedrockModel]
    embedding: list[BedrockModel]
    # False when the key may list models but not check access to them.
    availability_checked: bool

    def find(self, model_id: str) -> BedrockModel | None:
        for entry in (*self.chat, *self.embedding):
            if entry.id == model_id:
                return entry
        return None


class BedrockConnectionError(Exception):
    """Listing failed for a reason the researcher can act on (FR-003)."""

    def __init__(self, reason: Reason, detail: str | None = None):
        self.reason = reason
        self.detail = detail
        super().__init__(_REASON_MESSAGES[reason])

    @property
    def message(self) -> str:
        return _REASON_MESSAGES[self.reason]


def bedrock_regions() -> list[str]:
    """The regions botocore knows Bedrock in (shipped with the SDK, no call)."""
    return list(_bedrock_regions())


@lru_cache
def _bedrock_regions() -> tuple[str, ...]:
    # Loading the SDK's endpoint data takes a few hundred milliseconds, and it
    # only changes with the SDK.
    import boto3

    return tuple(boto3.session.Session().get_available_regions("bedrock"))


# --- Building the list (pure) ---------------------------------------------


def _kind(summary: dict[str, Any]) -> Literal["chat", "embedding"] | None:
    outputs = set(summary.get("outputModalities") or [])
    inputs = set(summary.get("inputModalities") or [])
    if "EMBEDDING" in outputs:
        return "embedding"
    # Text in and text out; image-, video- and speech-only models aren't offered.
    if "TEXT" in outputs and "TEXT" in inputs:
        return "chat"
    return None


def _profile_label(name: str, profile_id: str) -> str:
    prefix = profile_id.split(".", 1)[0]
    scope = _PROFILE_SCOPES.get(prefix, prefix.upper())
    return f"{name} · {scope} cross-region"


def _model_id_from_arn(arn: str) -> str:
    return arn.rsplit("foundation-model/", 1)[-1]


def availability_of(response: dict[str, Any]) -> Access:
    """Whether the account can call the model, why not, and what to know."""
    if response.get("regionAvailability") == "NOT_AVAILABLE":
        return False, "Not offered in this region.", None
    if response.get("authorizationStatus") == "NOT_AUTHORIZED":
        return False, "This key's permissions don't allow calling this model.", None
    if response.get("entitlementAvailability") == "NOT_AVAILABLE":
        return False, "Not enabled for this account. Request access in the Bedrock console.", None
    agreement = (response.get("agreementAvailability") or {}).get("status")
    if agreement == "ERROR":
        return False, "AWS couldn't subscribe this account to the provider's terms.", None
    if agreement == "PENDING":
        # Calls can work while the subscription is finalised.
        return True, None, "The subscription to the provider's terms is still being finalised."
    if agreement == "NOT_AVAILABLE":
        return True, None, SUBSCRIBE_NOTE
    return True, None, None


def build_entries(
    summaries: list[dict[str, Any]],
    profiles: list[dict[str, Any]],
    availability: dict[str, Access | None],
) -> tuple[list[BedrockModel], list[BedrockModel]]:
    """Chat and embedding entries, sorted by maker then name. `availability`
    maps a foundation model ID to its Access, or None if unknown."""
    profiles_by_model: dict[str, list[dict[str, Any]]] = {}
    for profile in profiles:
        for model in profile.get("models") or []:
            model_id = _model_id_from_arn(model.get("modelArn", ""))
            group = profiles_by_model.setdefault(model_id, [])
            if profile not in group:
                group.append(profile)

    chat: list[BedrockModel] = []
    embedding: list[BedrockModel] = []
    for summary in summaries:
        kind = _kind(summary)
        if kind is None:
            continue
        model_id = summary["modelId"]
        common = dict(
            provider=summary.get("providerName") or "",
            kind=kind,
            accepts_images="IMAGE" in (summary.get("inputModalities") or []),
            legacy=(summary.get("modelLifecycle") or {}).get("status") == "LEGACY",
            model_id=model_id,
        )
        known = availability.get(model_id)
        access = dict(
            available=known[0] if known else None,
            reason=known[1] if known else None,
            note=known[2] if known else None,
        )
        name = summary.get("modelName") or model_id
        if "ON_DEMAND" in (summary.get("inferenceTypesSupported") or []):
            entries = [BedrockModel(id=model_id, name=name, **common, **access)]
        else:
            # Only through cross-region profiles; provisioned-only models have
            # none and aren't offered.
            entries = [
                BedrockModel(
                    id=profile["inferenceProfileId"],
                    name=_profile_label(name, profile["inferenceProfileId"]),
                    **common,
                    **access,
                )
                for profile in profiles_by_model.get(model_id, [])
            ]
        (chat if kind == "chat" else embedding).extend(entries)

    def order(entry: BedrockModel) -> tuple:
        return (entry.provider.casefold(), entry.legacy, entry.name.casefold(), entry.id)

    return sorted(chat, key=order), sorted(embedding, key=order)


# --- Calling AWS -------------------------------------------------------------


def classify_error(exc: BaseException) -> BedrockConnectionError:
    """A botocore failure as one of FR-003's reasons."""
    from botocore.exceptions import (
        ClientError,
        EndpointConnectionError,
        HTTPClientError,
        NoRegionError,
    )
    from botocore.exceptions import (
        ConnectionError as BotoConnectionError,
    )

    if isinstance(exc, BedrockConnectionError):
        return exc
    if isinstance(exc, NoRegionError):
        return BedrockConnectionError("region_unsupported")
    if isinstance(exc, ClientError):
        error = exc.response.get("Error") or {}
        code = error.get("Code", "")
        message = error.get("Message", "") or ""
        status = (exc.response.get("ResponseMetadata") or {}).get("HTTPStatusCode")
        if code == "ExpiredTokenException" or "expired" in message.casefold():
            return BedrockConnectionError("key_expired", code)
        if code in (
            "UnrecognizedClientException",
            "InvalidSignatureException",
            "AccessDeniedException",
            "UnauthorizedException",
        ) or status in (401, 403):
            return BedrockConnectionError("key_refused", code)
        return BedrockConnectionError("unexpected", code or None)
    if isinstance(exc, EndpointConnectionError | BotoConnectionError | HTTPClientError):
        return BedrockConnectionError("network", type(exc).__name__)
    return BedrockConnectionError("unexpected", type(exc).__name__)


def control_client(api_key: str, region: str) -> Any:
    from botocore.config import Config
    from langchain_aws.utils import create_aws_client
    from pydantic import SecretStr

    return create_aws_client(
        service_name="bedrock",
        region_name=region,
        api_key=SecretStr(api_key),
        config=Config(connect_timeout=5, read_timeout=15, retries={"mode": "standard"}),
    )


def _list_profiles(client: Any) -> list[dict[str, Any]]:
    profiles: list[dict[str, Any]] = []
    kwargs: dict[str, Any] = {"typeEquals": "SYSTEM_DEFINED", "maxResults": 1000}
    while True:
        page = client.list_inference_profiles(**kwargs)
        profiles.extend(page.get("inferenceProfileSummaries") or [])
        token = page.get("nextToken")
        if not token:
            return profiles
        kwargs["nextToken"] = token


def _check_availability(client: Any, model_ids: list[str]) -> tuple[dict[str, Access | None], bool]:
    """Access for each model, and whether the key may check access at all.
    A refusal of the first call means the key can't: every model is then
    unknown, and Test is the check (plan.md, decision 3)."""
    from botocore.exceptions import ClientError

    if not model_ids:
        return {}, True
    try:
        first = client.get_foundation_model_availability(modelId=model_ids[0])
    except ClientError as exc:
        if classify_error(exc).reason == "key_refused":
            logger.info("This Bedrock key can't check model access; marking it unknown")
            return {model_id: None for model_id in model_ids}, False
        first = None
    results: dict[str, Access | None] = {model_ids[0]: availability_of(first) if first else None}

    def one(model_id: str) -> tuple[str, Access | None]:
        try:
            return model_id, availability_of(
                client.get_foundation_model_availability(modelId=model_id)
            )
        except Exception:  # noqa: BLE001 - one model's check failing leaves it unknown
            return model_id, None

    with ThreadPoolExecutor(max_workers=AVAILABILITY_WORKERS) as pool:
        results.update(pool.map(one, model_ids[1:]))
    return results, True


def fetch_catalog(api_key: str, region: str, client: Any | None = None) -> BedrockCatalog:
    """List the region's models now. Raises BedrockConnectionError."""
    if region not in bedrock_regions():
        raise BedrockConnectionError("region_unsupported")
    try:
        client = client or control_client(api_key, region)
        summaries = client.list_foundation_models().get("modelSummaries") or []
        profiles = _list_profiles(client)
    except Exception as exc:  # noqa: BLE001 - every failure maps to a reason
        raise classify_error(exc) from exc

    candidates = sorted({s["modelId"] for s in summaries if _kind(s) is not None})
    availability, checked = _check_availability(client, candidates)
    chat, embedding = build_entries(summaries, profiles, availability)
    return BedrockCatalog(
        region=region,
        fetched_at=datetime.now(UTC),
        chat=chat,
        embedding=embedding,
        availability_checked=checked,
    )


# --- Cache -------------------------------------------------------------------

_cache: dict[tuple[str, str], tuple[float, BedrockCatalog]] = {}
_cache_lock = threading.Lock()


def _cache_key(api_key: str, region: str) -> tuple[str, str]:
    # Hashed: the key itself is never kept as a dict key.
    return region, hashlib.sha256(api_key.encode()).hexdigest()


def list_bedrock_models(
    api_key: str,
    region: str,
    refresh: bool = False,
    fetch: Callable[[str, str], BedrockCatalog] = fetch_catalog,
    now: Callable[[], float] = time.monotonic,
) -> BedrockCatalog:
    """The cached list for this key and region, fetched when missing, older
    than CACHE_SECONDS, or `refresh`. Failures aren't cached."""
    key = _cache_key(api_key, region)
    with _cache_lock:
        cached = _cache.get(key)
    if cached and not refresh and now() - cached[0] < CACHE_SECONDS:
        return cached[1]
    catalog = fetch(api_key, region)
    with _cache_lock:
        _cache[key] = (now(), catalog)
    return catalog


def cached_catalog(api_key: str, region: str) -> BedrockCatalog | None:
    """The list if one is cached and fresh; never calls AWS."""
    with _cache_lock:
        cached = _cache.get(_cache_key(api_key, region))
    if cached and time.monotonic() - cached[0] < CACHE_SECONDS:
        return cached[1]
    return None


def clear_cache() -> None:
    with _cache_lock:
        _cache.clear()
