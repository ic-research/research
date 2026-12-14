"""What went wrong when an AI task failed, in words the researcher can act on
(specs/013-bedrock-models, FR-012, FR-013).

Every message names the task, the provider and the model, then the cause,
and passes through redact() so no configured key can reach a response, a
saved chat turn or a log.
"""

from __future__ import annotations

from app.providers.runtime import DEFAULT_TASK, ModelChoice, get_provider_runtime

TASK_LABELS = {
    "chat": "Chat",
    "writing": "Article writing",
    "evaluate": "Evaluate",
    "extend": "Extend",
    "reindex": "Re-indexing",
    DEFAULT_TASK: "Default model",
}
PROVIDER_LABELS = {
    "openai": "OpenAI",
    "anthropic": "Anthropic",
    "openrouter": "OpenRouter",
    "gemini": "Gemini",
    "sarvam": "Sarvam",
    "bedrock": "Bedrock",
    "voyage": "Voyage",
}

MAX_DETAIL = 300
_HIDDEN = "••••"


class EmbeddingCallError(Exception):
    """The embedding model failed while a task searched the papers, so the
    failure is the embedding model's, not the task's chat model's."""

    def __init__(
        self, cause: BaseException, provider: str | None = None, model: str | None = None
    ):
        self.cause = cause
        # The index's embedding model; the configured one when not given.
        self.provider = provider
        self.model = model
        super().__init__(str(cause))


class NoStructuredAnswer(Exception):
    """The model answered without the structured result the task asked for
    (langchain's tool parser gives None when the model doesn't call the tool)."""


def require_structured(result):
    if result is None:
        raise NoStructuredAnswer()
    return result


def redact(text: str) -> str:
    """`text` with every configured key's value hidden."""
    runtime = get_provider_runtime()
    secrets = [
        runtime.openai_api_key,
        runtime.anthropic_api_key,
        runtime.openrouter_api_key,
        runtime.gemini_api_key,
        runtime.sarvam_api_key,
        runtime.voyage_api_key,
        runtime.bedrock_api_key,
    ]
    for secret in sorted({s for s in secrets if s}, key=len, reverse=True):
        text = text.replace(secret, _HIDDEN)
    return text


def _detail(text: str) -> str:
    text = " ".join(text.split())
    return text if len(text) <= MAX_DETAIL else text[: MAX_DETAIL - 1] + "…"


# --- Causes ------------------------------------------------------------------

_THROTTLED = (
    "the provider is limiting requests right now. Wait a minute and try again, or choose "
    "another model."
)
_KEY_REFUSED = "the provider refused the API key. Check it in Settings."
_KEY_EXPIRED = "the API key has expired. Paste a new one in Settings."
_NETWORK = "couldn't reach the provider. Check the network connection and try again."
_TIMED_OUT = "the model took too long to answer. Try again, or choose a faster model."
_PROVIDER_DOWN = "the provider had a problem running the model. Try again in a moment."
_NO_STRUCTURE = (
    "the model didn't return the structured answer this task needs. Choose a model that "
    "supports tool use."
)


def _bedrock_cause(exc: BaseException) -> str | None:
    from botocore.exceptions import (
        ClientError,
        ConnectTimeoutError,
        EndpointConnectionError,
        ReadTimeoutError,
    )

    if isinstance(exc, ReadTimeoutError | ConnectTimeoutError):
        return _TIMED_OUT
    if isinstance(exc, EndpointConnectionError):
        return _NETWORK
    if not isinstance(exc, ClientError):
        return None

    error = exc.response.get("Error") or {}
    code = error.get("Code", "")
    message = error.get("Message", "") or ""
    lowered = message.casefold()

    if code in ("ThrottlingException", "ServiceQuotaExceededException", "TooManyRequestsException"):
        # Seen live (T015): a daily token quota, which waiting a minute won't fix.
        if "per day" in lowered:
            return (
                "this AWS account has used its daily token quota for the model. Try again "
                "tomorrow, choose another provider, or ask AWS for a higher quota (Service "
                "Quotas, Amazon Bedrock)."
            )
        return _THROTTLED
    if code == "ExpiredTokenException" or ("expired" in lowered and "token" in lowered):
        return _KEY_EXPIRED
    if code in ("UnrecognizedClientException", "InvalidSignatureException"):
        return _KEY_REFUSED
    if code == "AccessDeniedException":
        # Seen live (T015), though AWS's own availability check said authorized.
        if "not available for this account" in lowered:
            return (
                "AWS says this model isn't available for this account yet. Choose another "
                "model, or ask AWS (support or your account team) to enable it."
            )
        # Seen live (T015): Marketplace can't subscribe without a payment method.
        if "payment instrument" in lowered:
            return (
                "AWS Marketplace needs a valid payment method on this AWS account before it can "
                "subscribe to this model. Add one in the AWS Billing console, then try again "
                "after a few minutes."
            )
        if "use case" in lowered:
            return (
                "Anthropic needs this account's use-case details first. Submit them once "
                "in the Bedrock console (Model catalog, any Anthropic model)."
            )
        if "marketplace" in lowered or "subscri" in lowered:
            return (
                "AWS couldn't subscribe this account to the model's terms. The key's role needs "
                "the aws-marketplace:Subscribe permission, or an administrator can enable the "
                "model once in the Bedrock console."
            )
        return (
            "this account doesn't have access to the model. Check its access in the Bedrock "
            "console."
        )
    if code == "ValidationException":
        if "on-demand throughput" in lowered or "inference profile" in lowered:
            return (
                "this model can only be called through a cross-region profile. Choose its "
                'profile (for example "… · Global cross-region") in Settings.'
            )
        if "model identifier is invalid" in lowered:
            return (
                "this region doesn't offer the model. Choose another model or region in Settings."
            )
        if "tool" in lowered and ("support" in lowered or "use" in lowered):
            return _NO_STRUCTURE
        return f"the provider rejected the request: {_detail(message)}"
    if code == "ResourceNotFoundException":
        return "the model isn't available in this region any more. Choose another in Settings."
    if code == "ModelNotReadyException":
        return "the model is still starting up. Try again in a minute."
    if code in ("ModelTimeoutException",):
        return _TIMED_OUT
    if code in ("ServiceUnavailableException", "InternalServerException", "ModelErrorException"):
        return _PROVIDER_DOWN
    return f"{code or 'the provider returned an error'}: {_detail(message)}" if message else None


# Sarvam's own causes (specs/016-sarvam-models, FR-008), matched on the HTTP
# status and the body's code first, as probed on 2026-12-04 (plan.md).
_SARVAM_NO_CREDITS = (
    "the Sarvam account has run out of credits. Add credits in the Sarvam dashboard, or "
    "choose another provider."
)
_SARVAM_NOT_ENABLED = (
    "Sarvam hasn't enabled this model for your account. Models such as DeepSeek V4 Pro and "
    "Kimi K3.1 Pro need access arranged with Sarvam; choose one of the listed models."
)
_SARVAM_THROTTLED = f"{_THROTTLED} A higher Sarvam plan raises the limit."


def _sarvam_cause(exc: BaseException) -> str | None:
    status = getattr(exc, "status_code", None)
    body = getattr(exc, "body", None)
    body = body if isinstance(body, dict) else {}
    code = body.get("code")
    message = str(body.get("message") or exc).casefold()
    if status == 402 or code == "insufficient_quota_error":
        return _SARVAM_NO_CREDITS
    if status == 429:
        return _SARVAM_THROTTLED
    if status == 400 and (
        "provisioned throughput" in message or "not enabled for your organisation" in message
    ):
        return _SARVAM_NOT_ENABLED
    return None


def _sdk_cause(exc: BaseException) -> str | None:
    """OpenAI, Anthropic and Gemini SDKs name their failures alike."""
    name = type(exc).__name__
    if name in ("AuthenticationError", "PermissionDeniedError", "Unauthenticated"):
        return _KEY_REFUSED
    if name in ("RateLimitError", "ResourceExhausted"):
        return _THROTTLED
    if name in ("APITimeoutError", "DeadlineExceeded"):
        return _TIMED_OUT
    if name in ("APIConnectionError", "ConnectError", "ServiceUnavailable"):
        return _NETWORK
    if name in ("NotFoundError", "NotFound"):
        return "the provider doesn't know this model. Check the model ID in Settings."
    if name in ("InternalServerError", "OverloadedError"):
        return _PROVIDER_DOWN
    return None


def _structure_cause(exc: BaseException) -> str | None:
    from langchain_core.exceptions import OutputParserException
    from pydantic import ValidationError

    if isinstance(exc, NoStructuredAnswer | OutputParserException | ValidationError):
        return _NO_STRUCTURE
    return None


def _cause(exc: BaseException, provider: str | None = None) -> str:
    if provider == "sarvam":
        cause = _sarvam_cause(exc)
        if cause:
            return cause
    for find in (_bedrock_cause, _sdk_cause, _structure_cause):
        cause = find(exc)
        if cause:
            return cause
    if isinstance(exc, TimeoutError):
        return _TIMED_OUT
    if isinstance(exc, ValueError) and str(exc):
        # The factories' own messages, e.g. a missing key or region.
        return str(exc)
    return _detail(str(exc)) or type(exc).__name__


def describe_failure(exc: BaseException, task: str, choice: ModelChoice | None = None) -> str:
    """'Article writing (Bedrock · us.anthropic.…): <cause>', key-free."""
    runtime = get_provider_runtime()
    label = TASK_LABELS.get(task, task)
    if isinstance(exc, EmbeddingCallError):
        provider_id = exc.provider or runtime.embedding_provider
        provider = PROVIDER_LABELS.get(provider_id, provider_id)
        model = exc.model or runtime.embedding_model_name
        where = f"{label}, searching your papers ({provider} · {model})"
        exc = exc.cause
    else:
        choice = choice or runtime.model_for(task)
        provider_id = choice.provider
        provider = PROVIDER_LABELS.get(provider_id, provider_id)
        where = f"{label} ({provider} · {choice.model})"
    return redact(f"{where}: {_cause(exc, provider_id)}")
