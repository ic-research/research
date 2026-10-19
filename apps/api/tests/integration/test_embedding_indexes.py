"""Embedding indexes: one collection per embedding model, one active
(specs/013-bedrock-models, FR-010, FR-011, T012). Runs on an in-memory
Qdrant, with fake embedding models of different vector sizes: no provider
is called."""

import uuid

import pytest
from qdrant_client import QdrantClient
from qdrant_client.models import Distance, PointStruct, VectorParams

from app.db import qdrant as qdrant_module
from app.ingestion import embed as embed_module
from app.ingestion import job as job_module
from app.ingestion.chunk import Chunk
from app.models.chunk_ref import ChunkRef
from app.models.document import IngestionStatus
from app.models.embedding_index import EmbeddingIndex, EmbeddingIndexDocument, IndexStatus
from app.providers.runtime import ProviderRuntime, set_provider_runtime
from app.search import indexes
from app.search import meaning as meaning_module
from tests.factories import make_document, make_project

TITAN = "amazon.titan-embed-text-v2:0"
DIMS = {"text-embedding-3-large": 3, TITAN: 4}


class FakeEmbeddings:
    """One embedding model: a vector size, and calls recorded."""

    def __init__(self, model: str, fail: bool = False):
        self.model = model
        self.size = DIMS[model]
        self.fail = fail
        self.documents: list[str] = []
        self.queries: list[str] = []

    def _vector(self, text: str) -> list[float]:
        # Passages about attention point one way, everything else another.
        first = 1.0 if "attention" in text.lower() else 0.0
        return [first, 1.0 - first] + [0.0] * (self.size - 2)

    def embed_documents(self, texts):
        if self.fail:
            raise RuntimeError("throttled")
        self.documents.extend(texts)
        return [self._vector(text) for text in texts]

    def embed_query(self, text):
        self.queries.append(text)
        return self._vector(text)


@pytest.fixture
def world(monkeypatch):
    client = QdrantClient(":memory:")
    for module in (qdrant_module, embed_module, meaning_module):
        monkeypatch.setattr(module, "get_qdrant_client", lambda: client)
    from app.agents.explainer import graph as explainer

    monkeypatch.setattr(explainer, "get_qdrant_client", lambda: client)
    models: dict[tuple[str, str], FakeEmbeddings] = {}
    failing: set[str] = set()

    def build(provider, model):
        key = (provider, model)
        if key not in models:
            models[key] = FakeEmbeddings(model, fail=model in failing)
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
    return {"client": client, "models": models, "failing": failing}


def _rows(fake_session, cls):
    return [obj for obj in fake_session._objects.values() if isinstance(obj, cls)]


def _with_passages(fake_session, document, count=2):
    for i in range(count):
        fake_session.add(
            ChunkRef(
                document_id=document.id, chunk_index=i, text=f"passage {i}", source_locator="p.1"
            )
        )


# --- Adopting today's index ------------------------------------------------


async def test_the_existing_collection_is_adopted_as_the_current_models_index(fake_session, world):
    project = make_project(fake_session)
    first, second = make_document(fake_session, project), make_document(fake_session, project)
    make_document(fake_session, project, title="Not indexed yet")
    _with_passages(fake_session, first)
    _with_passages(fake_session, second, 3)

    index = await indexes.active_index(fake_session)

    assert (index.provider, index.model_name) == ("openai", "text-embedding-3-large")
    assert index.collection == "document_chunks"
    assert index.status == IndexStatus.READY.value and index.active
    # spec 010's calibrated cut-off for this model.
    assert index.similarity_cutoff == 0.38
    assert await indexes.index_documents(fake_session, index.id) == {first.id, second.id}
    assert index.documents_total == index.documents_done == 2
    # Nothing was embedded.
    assert world["models"] == {}


async def test_adoption_happens_once(fake_session, world):
    document = make_document(fake_session, make_project(fake_session))
    _with_passages(fake_session, document)

    first = await indexes.active_index(fake_session)
    # Settings change afterwards: the adopted index keeps the model it was made with.
    world_runtime = indexes.get_provider_runtime()
    set_provider_runtime(
        ProviderRuntime(
            **{**world_runtime.__dict__, "embedding_model_name": "text-embedding-3-small"}
        )
    )
    again = await indexes.active_index(fake_session)

    assert again is first
    assert again.model_name == "text-embedding-3-large"
    assert len(_rows(fake_session, EmbeddingIndex)) == 1
    assert len(_rows(fake_session, EmbeddingIndexDocument)) == 1


async def test_an_inactive_original_index_is_made_active_again(fake_session, world):
    legacy = EmbeddingIndex(
        id=uuid.uuid4(),
        provider="openai",
        model_name="text-embedding-3-large",
        collection="document_chunks",
        status="failed",
        active=False,
        similarity_cutoff=0.38,
    )
    fake_session.add(legacy)
    assert await indexes.active_index(fake_session) is legacy
    assert legacy.active and legacy.status == "ready"
    assert len(_rows(fake_session, EmbeddingIndex)) == 1


def test_collection_names_and_cutoffs(monkeypatch):
    from types import SimpleNamespace

    # A configured default unlike the calibrated 0.38, so the two can't be confused.
    monkeypatch.setattr(
        indexes,
        "get_settings",
        lambda: SimpleNamespace(search_min_similarity=0.25, qdrant_collection="document_chunks"),
    )
    assert (
        indexes.collection_for("bedrock", TITAN) == "chunks__bedrock__amazon-titan-embed-text-v2-0"
    )
    assert indexes.collection_for("openai", "text-embedding-3-small") == (
        "chunks__openai__text-embedding-3-small"
    )
    assert indexes.is_index_collection("document_chunks")
    assert indexes.is_index_collection("chunks__bedrock__x")
    assert not indexes.is_index_collection("something_else")
    assert indexes.default_cutoff("openai", "text-embedding-3-large") == 0.38
    # Uncalibrated models start from the configured default.
    assert indexes.default_cutoff("bedrock", TITAN) == 0.25


# --- Ingestion writes to every live index -------------------------------------


def _building_index(fake_session, model=TITAN) -> EmbeddingIndex:
    index = EmbeddingIndex(
        id=uuid.uuid4(),
        provider="bedrock",
        model_name=model,
        collection=indexes.collection_for("bedrock", model),
        status=IndexStatus.BUILDING.value,
        active=False,
        documents_total=5,
        documents_done=2,
        similarity_cutoff=0.3,
    )
    fake_session.add(index)
    return index


async def _ingest(fake_session, monkeypatch, document):
    async def session_scope():
        yield fake_session

    async def keep_runtime(session):
        return None

    monkeypatch.setattr(job_module, "get_session_for_job", session_scope)
    monkeypatch.setattr(job_module, "refresh_provider_runtime", keep_runtime)
    monkeypatch.setattr(job_module, "parse_document", lambda data, name: ("# Paper", 1))
    monkeypatch.setattr(
        job_module,
        "chunk_markdown",
        lambda markdown: [
            Chunk(text="Attention routes tokens.", index=0, source_locator="p.1"),
            Chunk(text="Quantization uses three levels.", index=1, source_locator="p.2"),
        ],
    )
    await job_module.run_ingestion({}, str(document.id), b"%PDF", "paper.pdf")


async def test_a_paper_added_during_a_build_goes_into_both_indexes(
    fake_session, world, monkeypatch
):
    project = make_project(fake_session)
    active = await indexes.active_index(fake_session)
    building = _building_index(fake_session)
    document = make_document(fake_session, project, ingestion_status=IngestionStatus.PROCESSING)

    await _ingest(fake_session, monkeypatch, document)

    assert document.ingestion_status == IngestionStatus.READY
    client = world["client"]
    refs = {str(ref.id) for ref in _rows(fake_session, ChunkRef)}
    for index, size in ((active, 3), (building, 4)):
        points = client.scroll(index.collection, with_vectors=True)[0]
        # The same passages, under the ChunkRef ids, each with its own model.
        assert {str(p.id) for p in points} == refs
        assert all(len(p.vector) == size for p in points)
        assert all(p.payload["document_id"] == str(document.id) for p in points)
        assert document.id in await indexes.index_documents(fake_session, index.id)
    assert (building.documents_total, building.documents_done) == (6, 3)
    assert world["models"][("bedrock", TITAN)].documents == [
        "Attention routes tokens.",
        "Quantization uses three levels.",
    ]


async def test_a_failing_index_being_built_doesnt_fail_ingestion(fake_session, world, monkeypatch):
    project = make_project(fake_session)
    active = await indexes.active_index(fake_session)
    world["failing"].add(TITAN)
    building = _building_index(fake_session)
    document = make_document(fake_session, project, ingestion_status=IngestionStatus.PROCESSING)

    await _ingest(fake_session, monkeypatch, document)

    assert document.ingestion_status == IngestionStatus.READY
    assert document.id in await indexes.index_documents(fake_session, active.id)
    # Not recorded, so its rebuild picks the paper up.
    assert document.id not in await indexes.index_documents(fake_session, building.id)
    assert (building.documents_total, building.documents_done) == (5, 2)


async def test_a_failing_active_index_fails_ingestion(fake_session, world, monkeypatch):
    project = make_project(fake_session)
    await indexes.active_index(fake_session)
    world["failing"].add("text-embedding-3-large")
    document = make_document(fake_session, project, ingestion_status=IngestionStatus.PROCESSING)

    await _ingest(fake_session, monkeypatch, document)

    assert document.ingestion_status == IngestionStatus.FAILED
    assert _rows(fake_session, EmbeddingIndexDocument) == []


# --- Reading the active index ----------------------------------------------


def _collection(client, name, size, points):
    client.create_collection(name, vectors_config=VectorParams(size=size, distance=Distance.COSINE))
    client.upsert(name, points=points)


async def test_search_reads_the_active_index_with_its_own_cutoff(fake_session, world):
    project = make_project(fake_session)
    document = make_document(fake_session, project)
    index = _building_index(fake_session)
    index.status, index.active, index.similarity_cutoff = "ready", True, 0.9
    client = world["client"]
    # The active collection: one close passage, one at cosine 0.71.
    _collection(
        client,
        index.collection,
        4,
        [
            PointStruct(
                id=str(uuid.uuid4()),
                vector=[1, 0, 0, 0],
                payload={"document_id": str(document.id), "text": "Close."},
            ),
            PointStruct(
                id=str(uuid.uuid4()),
                vector=[1, 1, 0, 0],
                payload={"document_id": str(document.id), "text": "Middling."},
            ),
        ],
    )
    # The old collection, which must not be read.
    _collection(
        client,
        "document_chunks",
        3,
        [
            PointStruct(
                id=str(uuid.uuid4()),
                vector=[1, 0, 0],
                payload={"document_id": str(document.id), "text": "Old."},
            )
        ],
    )

    hits = await meaning_module.search_meaning(fake_session, "attention")

    assert [hit.snippet for hit in hits] == ["Close."]
    assert world["models"][("bedrock", TITAN)].queries == ["attention"]

    index.similarity_cutoff = 0.5
    hits = await meaning_module.search_meaning(fake_session, "attention")
    assert [hit.snippet for hit in hits] == ["Close.", "Middling."]


async def test_chat_retrieval_reads_the_index_its_given(world):
    from app.agents.explainer.graph import retrieve_node

    document_id = str(uuid.uuid4())
    client = world["client"]
    collection = indexes.collection_for("bedrock", TITAN)
    _collection(
        client,
        collection,
        4,
        [
            PointStruct(
                id=str(uuid.uuid4()),
                vector=[1, 0, 0, 0],
                payload={"document_id": document_id, "text": "Attention.", "source_locator": "p.1"},
            )
        ],
    )
    state = await retrieve_node(
        {
            "document_id": document_id,
            "document_ids": [document_id],
            "focused_document_id": None,
            "question": "What is attention?",
            "selected_text": None,
            "images": [],
            "retrieved_chunks": [],
            "index": {"collection": collection, "provider": "bedrock", "model": TITAN},
        }
    )
    assert [chunk["text"] for chunk in state["retrieved_chunks"]] == ["Attention."]
    assert world["models"][("bedrock", TITAN)].queries == ["What is attention?"]


async def test_the_chat_route_passes_the_active_index(client, fake_session, world, monkeypatch):
    from app.api import chat as chat_module

    project = make_project(fake_session)
    make_document(fake_session, project)
    active = await indexes.active_index(fake_session)
    seen = {}

    async def fake_run_explainer(document_ids, question, selected_text, **kwargs):
        seen.update(kwargs)
        return {"status": "complete", "answer": "Yes.", "cited_chunk_ids": []}

    monkeypatch.setattr(chat_module, "run_explainer", fake_run_explainer)
    monkeypatch.setattr(chat_module, "refresh_provider_runtime", _no_refresh)
    response = await client.post(f"/api/projects/{project.id}/chat", json={"question": "Why?"})

    assert response.status_code == 200
    assert seen["index"] == indexes.target(active)


async def _no_refresh(session):
    return None


# --- Deleting a paper ----------------------------------------------------------


def test_deleting_a_paper_clears_it_from_every_index_and_nothing_else(world):
    client = world["client"]
    gone, kept = str(uuid.uuid4()), str(uuid.uuid4())

    def points(size):
        return [
            PointStruct(
                id=str(uuid.uuid4()),
                vector=[1.0] + [0.0] * (size - 1),
                payload={"document_id": owner},
            )
            for owner in (gone, gone, kept)
        ]

    _collection(client, "document_chunks", 3, points(3))
    _collection(client, indexes.collection_for("bedrock", TITAN), 4, points(4))
    _collection(client, "someone_elses_collection", 3, points(3))

    qdrant_module.delete_document_points(uuid.UUID(gone))

    for name, left in (
        ("document_chunks", {kept}),
        (indexes.collection_for("bedrock", TITAN), {kept}),
        ("someone_elses_collection", {gone, kept}),
    ):
        owners = {p.payload["document_id"] for p in client.scroll(name)[0]}
        assert owners == left, name
