"""Fakes for the embedding index tests (specs/013-bedrock-models): an
in-memory Qdrant and embedding models with their own vector sizes. Nothing
here calls a provider."""

from qdrant_client import QdrantClient

from app.db import qdrant as qdrant_module
from app.ingestion import embed as embed_module
from app.providers.runtime import ProviderRuntime, set_provider_runtime
from app.search import meaning as meaning_module

TITAN = "amazon.titan-embed-text-v2:0"
COHERE = "cohere.embed-english-v3"
DIMS = {"text-embedding-3-large": 3, "text-embedding-3-small": 3, TITAN: 4, COHERE: 5}


class FakeEmbeddings:
    """One embedding model: a vector size, and calls recorded."""

    def __init__(self, model: str, world: dict):
        self.model = model
        self.size = DIMS[model]
        self.world = world
        self.documents: list[str] = []
        self.queries: list[str] = []

    def _vector(self, text: str) -> list[float]:
        # Passages about attention point one way, everything else another.
        first = 1.0 if "attention" in text.lower() else 0.0
        return [first, 1.0 - first] + [0.0] * (self.size - 2)

    def embed_documents(self, texts):
        if self.model in self.world["failing"]:
            raise RuntimeError("throttled")
        # Fail only on passages containing this text, to stop a build part way.
        word = self.world["fail_on"].get(self.model)
        if word and any(word in text for text in texts):
            raise RuntimeError(f"throttled on {word}")
        hook = self.world["during_embed"]
        if hook:
            hook(self.model, texts)
        self.documents.extend(texts)
        return [self._vector(text) for text in texts]

    def embed_query(self, text):
        self.queries.append(text)
        return self._vector(text)


def install_world(monkeypatch):
    client = QdrantClient(":memory:")
    for module in (qdrant_module, embed_module, meaning_module):
        monkeypatch.setattr(module, "get_qdrant_client", lambda: client)
    from app.agents.explainer import graph as explainer

    monkeypatch.setattr(explainer, "get_qdrant_client", lambda: client)
    models: dict[tuple[str, str], FakeEmbeddings] = {}
    world = {
        "client": client,
        "models": models,
        # Models whose every call fails.
        "failing": set(),
        # model -> a word: calls with a passage containing it fail.
        "fail_on": {},
        # Called with (model, texts) before each embedding call.
        "during_embed": None,
    }

    def build(provider, model):
        key = (provider, model)
        if key not in models:
            models[key] = FakeEmbeddings(model, world)
        return models[key]

    for module in (embed_module, meaning_module, explainer):
        monkeypatch.setattr(module, "build_embeddings", build)
    set_provider_runtime(
        ProviderRuntime(
            chat_provider="openai",
            chat_model_name="gpt-4o",
            embedding_provider="openai",
            embedding_model_name="text-embedding-3-large",
            openai_api_key="sk-test-aaaaaaaa",
            anthropic_api_key=None,
            openrouter_api_key=None,
            gemini_api_key=None,
            voyage_api_key=None,
            bedrock_api_key="bedrock-test-key-0000",
            bedrock_region="ap-south-1",
        )
    )
    return world
