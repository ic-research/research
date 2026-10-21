"""Failure messages for AI tasks (specs/013-bedrock-models, FR-012, FR-013):
they name the task, the provider and the model, say what to do, and never
contain a configured key."""

import uuid

import pytest
from botocore.exceptions import ClientError, EndpointConnectionError, ReadTimeoutError

from app.models.note import Note
from app.providers.errors import (
    EmbeddingCallError,
    describe_failure,
    redact,
    require_structured,
)
from app.providers.runtime import ModelChoice, ProviderRuntime, set_provider_runtime
from tests.factories import make_project

BEDROCK_KEY = "bedrock-secret-key-abcdefghijklmnop"
OPENAI_KEY = "sk-openai-secret-qrstuvwxyz123456"
WRITING = "global.anthropic.claude-sonnet-5"


@pytest.fixture(autouse=True)
def runtime():
    value = ProviderRuntime(
        chat_provider="openai",
        chat_model_name="gpt-4o",
        embedding_provider="bedrock",
        embedding_model_name="amazon.titan-embed-text-v2:0",
        openai_api_key=OPENAI_KEY,
        anthropic_api_key=None,
        openrouter_api_key=None,
        gemini_api_key=None,
        voyage_api_key=None,
        bedrock_api_key=BEDROCK_KEY,
        bedrock_region="ap-south-1",
        task_models={"writing": ModelChoice("bedrock", WRITING, True)},
    )
    set_provider_runtime(value)
    return value


def _aws(code: str, message: str = "", status: int = 400) -> ClientError:
    return ClientError(
        {
            "Error": {"Code": code, "Message": message},
            "ResponseMetadata": {"HTTPStatusCode": status},
        },
        "Converse",
    )


PREFIX = f"Article writing (Bedrock · {WRITING}): "


@pytest.mark.parametrize(
    "error, words",
    [
        (_aws("ThrottlingException", "Too many requests, please wait.", 429), "limiting requests"),
        (_aws("ServiceQuotaExceededException", "", 429), "limiting requests"),
        # Seen live in T015.
        (
            _aws(
                "AccessDeniedException",
                "Model access is denied due to INVALID_PAYMENT_INSTRUMENT:A valid payment "
                "instrument must be provided.. Your AWS Marketplace subscription for this model "
                "cannot be completed at this time.",
                403,
            ),
            "valid payment method",
        ),
        (
            _aws(
                "ThrottlingException",
                "Too many tokens per day, please wait before trying again.",
                429,
            ),
            "daily token quota",
        ),
        (
            _aws(
                "AccessDeniedException",
                "anthropic.claude-sonnet-5 is not available for this account. You can explore "
                "other available models on Amazon Bedrock.",
                403,
            ),
            "isn't available for this account yet",
        ),
        (
            _aws("ExpiredTokenException", "The security token included in the request is expired"),
            "expired",
        ),
        (_aws("AccessDeniedException", "Bearer token has expired."), "expired"),
        (
            _aws("UnrecognizedClientException", "The security token is invalid.", 403),
            "refused the API key",
        ),
        (
            _aws(
                "AccessDeniedException",
                "Model use case details have not been submitted for this account. Fill out the "
                "Anthropic use case details form before using the model.",
                403,
            ),
            "use-case details",
        ),
        (
            _aws(
                "AccessDeniedException",
                "Model access is denied due to IAM user or service role is not authorized to "
                "perform the required AWS Marketplace actions (aws-marketplace:ViewSubscriptions, "
                "aws-marketplace:Subscribe) to enable access to this model.",
                403,
            ),
            "aws-marketplace:Subscribe",
        ),
        (
            _aws(
                "AccessDeniedException",
                "You don't have access to the model with the specified model ID.",
                403,
            ),
            "doesn't have access to the model",
        ),
        (
            _aws(
                "ValidationException",
                "Invocation of model ID anthropic.claude-sonnet-5 with on-demand throughput isn’t "
                "supported. Retry your request with the ID or ARN of an inference profile that "
                "contains this model.",
            ),
            "cross-region profile",
        ),
        (
            _aws("ValidationException", "The provided model identifier is invalid."),
            "region doesn't offer",
        ),
        (_aws("ValidationException", "This model doesn't support tool use."), "structured answer"),
        (
            _aws("ResourceNotFoundException", "Model not found.", 404),
            "isn't available in this region",
        ),
        (_aws("ModelNotReadyException", "", 429), "starting up"),
        (_aws("ModelTimeoutException", "", 408), "took too long"),
        (_aws("ServiceUnavailableException", "", 503), "had a problem"),
        (_aws("InternalServerException", "", 500), "had a problem"),
        (
            ReadTimeoutError(endpoint_url="https://bedrock-runtime.ap-south-1.amazonaws.com"),
            "took too long",
        ),
        (
            EndpointConnectionError(
                endpoint_url="https://bedrock-runtime.ap-south-1.amazonaws.com"
            ),
            "couldn't reach",
        ),
    ],
)
def test_bedrock_failures_name_the_task_model_and_cause(error, words):
    message = describe_failure(error, "writing")
    assert message.startswith(PREFIX)
    assert words in message


def test_other_validation_errors_pass_on_what_aws_said():
    message = describe_failure(
        _aws(
            "ValidationException",
            "The maximum tokens you requested exceeds the model limit of 8192.",
        ),
        "writing",
    )
    assert message == PREFIX + (
        "the provider rejected the request: The maximum tokens you requested exceeds the model "
        "limit of 8192."
    )
    long = describe_failure(_aws("ValidationException", "word " * 200), "writing")
    assert len(long) < len(PREFIX) + 400
    assert long.endswith("…")


def _named(name: str) -> type[Exception]:
    return type(name, (Exception,), {})


@pytest.mark.parametrize(
    "name, words",
    [
        ("AuthenticationError", "refused the API key"),
        ("PermissionDeniedError", "refused the API key"),
        ("RateLimitError", "limiting requests"),
        ("APITimeoutError", "took too long"),
        ("APIConnectionError", "couldn't reach"),
        ("NotFoundError", "doesn't know this model"),
        ("InternalServerError", "had a problem"),
        ("ResourceExhausted", "limiting requests"),
    ],
)
def test_other_providers_failures_are_explained_alike(name, words):
    message = describe_failure(_named(name)("details"), "chat")
    assert message.startswith("Chat (OpenAI · gpt-4o): ")
    assert words in message


def test_a_missing_structured_answer_says_which_models_work():
    with pytest.raises(Exception) as caught:
        require_structured(None)
    message = describe_failure(caught.value, "evaluate")
    assert message.startswith("Evaluate (OpenAI · gpt-4o): ")
    assert "supports tool use" in message
    assert require_structured("a result") == "a result"


def test_the_factories_own_messages_pass_through():
    message = describe_failure(
        ValueError("Bedrock needs an API key and a region. Add them in Settings."), "writing"
    )
    assert message == PREFIX + "Bedrock needs an API key and a region. Add them in Settings."


def test_an_unknown_failure_keeps_its_text():
    assert describe_failure(RuntimeError("provider unavailable"), "extend") == (
        "Extend (OpenAI · gpt-4o): provider unavailable"
    )
    assert describe_failure(RuntimeError(), "extend") == "Extend (OpenAI · gpt-4o): RuntimeError"


def test_a_failed_paper_search_names_the_embedding_model():
    message = describe_failure(EmbeddingCallError(_aws("ThrottlingException", "", 429)), "chat")
    assert message.startswith(
        "Chat, searching your papers (Bedrock · amazon.titan-embed-text-v2:0): "
    )
    assert "limiting requests" in message


def test_an_unsaved_choice_is_named_when_given():
    message = describe_failure(
        _aws("ThrottlingException", "", 429),
        "chat",
        ModelChoice("bedrock", "apac.amazon.nova-micro-v1:0"),
    )
    assert message.startswith("Chat (Bedrock · apac.amazon.nova-micro-v1:0): ")


@pytest.mark.parametrize(
    "error",
    [
        RuntimeError(f"Request failed with Authorization: Bearer {BEDROCK_KEY}"),
        ValueError(f"bad key {OPENAI_KEY}"),
        _aws("ValidationException", f"Header value {BEDROCK_KEY} is malformed"),
        EmbeddingCallError(RuntimeError(f"token {BEDROCK_KEY}")),
    ],
)
def test_keys_never_appear(error):
    for task in ("chat", "writing", "evaluate", "extend"):
        message = describe_failure(error, task)
        assert BEDROCK_KEY not in message
        assert OPENAI_KEY not in message
        assert "••••" in message


def test_redact_hides_every_configured_key():
    assert redact(f"a {BEDROCK_KEY} b {OPENAI_KEY} c") == "a •••• b •••• c"
    assert redact("nothing secret") == "nothing secret"


# --- Through the agents and a route ------------------------------------------


async def test_an_agents_failure_reaches_the_route_named_and_key_free(
    client, fake_session, monkeypatch
):
    from app.agents.article_writer import graph as writer

    async def failing(state):
        raise _aws("AccessDeniedException", f"Denied for token {BEDROCK_KEY}", 403)

    monkeypatch.setattr(writer, "generate_node", failing)
    monkeypatch.setattr(writer, "_generate_graph", None)
    # The route refreshes settings from the database: keep this test's runtime.
    monkeypatch.setattr("app.api.articles.refresh_provider_runtime", _keep_runtime)

    project = make_project(fake_session)
    fake_session.add(Note(project_id=project.id, content="Notes to write from."))
    response = await client.post(f"/api/projects/{project.id}/article")

    assert response.status_code == 502
    message = response.json()["message"]
    assert message.startswith(PREFIX)
    assert "doesn't have access" in message
    assert BEDROCK_KEY not in response.text


async def _keep_runtime(session):
    return None


async def test_every_agent_reports_through_describe_failure(monkeypatch):
    from app.agents.article_evaluator import graph as evaluator
    from app.agents.explainer import graph as explainer
    from app.agents.note_extender import graph as extender

    async def failing(state):
        raise RuntimeError(f"boom {BEDROCK_KEY}")

    monkeypatch.setattr(extender, "generate_node", failing)
    monkeypatch.setattr(extender, "_compiled_graph", None)
    result = await extender.run_note_extender(uuid.uuid4(), "passage", "context")
    assert result["error"] == "Extend (OpenAI · gpt-4o): boom ••••"

    monkeypatch.setattr(evaluator, "evaluate_node", failing)
    monkeypatch.setattr(evaluator, "_evaluate_graph", None)
    result = await evaluator.run_article_evaluator(
        "notes", "Title", [{"heading": "H", "content": "C"}]
    )
    assert result["error"] == "Evaluate (OpenAI · gpt-4o): boom ••••"

    monkeypatch.setattr(explainer, "retrieve_node", failing)
    monkeypatch.setattr(explainer, "_compiled_graph", None)
    result = await explainer.run_explainer([uuid.uuid4()], "What is this?", None)
    assert result["error"] == "Chat (OpenAI · gpt-4o): boom ••••"


async def test_a_failed_search_in_chat_is_the_embedding_models(monkeypatch):
    from app.agents.explainer import graph as explainer

    class Throttled:
        def embed_query(self, text):
            raise _aws("ThrottlingException", "Too many requests.", 429)

    monkeypatch.setattr(explainer, "get_embeddings", lambda: Throttled())
    monkeypatch.setattr(explainer, "_compiled_graph", None)
    result = await explainer.run_explainer([uuid.uuid4()], "What is this?", None)

    assert result["status"] == "failed"
    assert result["error"].startswith(
        "Chat, searching your papers (Bedrock · amazon.titan-embed-text-v2:0): "
    )
    assert "limiting requests" in result["error"]
