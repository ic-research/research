"""Tests for app.search.meaning.search_meaning (specs/010-cross-project-search,
T004). The embedding provider and the vector index are fakes that record
what they were asked, so no paid call is ever made and "no filter" /
"never called" are asserted, not assumed."""

import uuid
from types import SimpleNamespace

import pytest

from app.search import meaning
from app.search.meaning import (
    FETCH_LIMIT,
    MAX_PASSAGES,
    PASSAGES_PER_PAPER,
    MeaningUnavailable,
    search_meaning,
)
from tests.factories import make_document, make_project

VECTOR = [0.1, 0.2, 0.3]


class FakeEmbeddings:
    def __init__(self, error=None):
        self.error = error
        self.queries: list[str] = []

    def embed_query(self, text):
        self.queries.append(text)
        if self.error:
            raise self.error
        return VECTOR


class FakeIndex:
    def __init__(self, points=(), size=len(VECTOR), exists=True, error_on=None):
        self.points = list(points)
        self.size = size
        self.exists = exists
        self.error_on = error_on
        self.queries: list[dict] = []

    def _maybe_fail(self, step):
        if self.error_on == step:
            raise ConnectionError("index down")

    def collection_exists(self, name):
        self._maybe_fail("exists")
        return self.exists

    def get_collection(self, name):
        vectors = SimpleNamespace(size=self.size)
        return SimpleNamespace(config=SimpleNamespace(params=SimpleNamespace(vectors=vectors)))

    def query_points(self, **kwargs):
        self._maybe_fail("query")
        self.queries.append(kwargs)
        return SimpleNamespace(points=self.points)


def point(document, score, text="Some passage text.", locator="**1. Introduction**"):
    return SimpleNamespace(
        id=str(uuid.uuid4()),
        score=score,
        payload={
            "document_id": str(document.id if hasattr(document, "id") else document),
            "project_id": "ignored",
            "text": text,
            "source_locator": locator,
        },
    )


@pytest.fixture
def world(monkeypatch):
    """Installs fakes; returns a function to configure them per test."""

    def install(index=None, embeddings=None, provider="openai", key="sk-test", threshold=0.3):
        index = index or FakeIndex()
        embeddings = embeddings or FakeEmbeddings()
        monkeypatch.setattr(meaning, "get_qdrant_client", lambda: index)
        built: list[tuple[str, str]] = []

        def build(provider_id, model):
            built.append((provider_id, model))
            return embeddings

        monkeypatch.setattr(meaning, "build_embeddings", build)
        monkeypatch.setattr(
            meaning,
            "get_provider_runtime",
            lambda: SimpleNamespace(
                embedding_provider=provider,
                openai_api_key=key,
                voyage_api_key=key,
                bedrock_api_key=key,
            ),
        )

        async def active(session):
            # The active embedding index (specs/013-bedrock-models).
            return SimpleNamespace(
                collection="document_chunks",
                similarity_cutoff=threshold,
                provider=provider,
                model_name="text-embedding-3-large",
            )

        monkeypatch.setattr(meaning, "active_index", active)
        return index, embeddings

    return install


async def test_passages_come_back_best_first_labelled_from_postgres(fake_session, world):
    project = make_project(fake_session, title="CAT-Q")
    paper = make_document(fake_session, project=project, title="CAT-Q paper")
    index, embeddings = world(
        index=FakeIndex(
            [
                point(paper, 0.52, "**Ternary** weights use three levels.", "**2. Method**"),
                point(
                    paper,
                    0.71,
                    "Routing collapse happens when...",
                    "**2. Method** > **2.1. Preliminary Concepts**",
                ),
            ]
        )
    )

    hits = await search_meaning(fake_session, "why do experts collapse")

    assert [h.similarity for h in hits] == [0.71, 0.52]
    best = hits[0]
    assert (best.project_id, best.document_id, best.title) == (project.id, paper.id, "CAT-Q paper")
    assert best.section == "2.1. Preliminary Concepts"  # the most specific heading
    assert hits[1].snippet == "Ternary weights use three levels."  # markdown removed
    assert embeddings.queries == ["why do experts collapse"]


async def test_the_query_spans_every_project_with_the_configured_threshold(fake_session, world):
    index, _ = world(threshold=0.42)
    await search_meaning(fake_session, "anything")
    [query] = index.queries
    assert query["query"] == VECTOR
    assert "query_filter" not in query  # no project or paper filter
    assert query["score_threshold"] == 0.42
    assert query["limit"] == FETCH_LIMIT


async def test_passages_from_deleted_papers_are_never_returned(fake_session, world):
    paper = make_document(fake_session, title="Still here")
    deleted_id = uuid.uuid4()
    world(index=FakeIndex([point(deleted_id, 0.9), point(paper, 0.5)]))
    hits = await search_meaning(fake_session, "q")
    assert [h.document_id for h in hits] == [paper.id]


async def test_one_paper_takes_at_most_three_places(fake_session, world):
    project = make_project(fake_session)
    dominant = make_document(fake_session, project=project, title="Dominant")
    others = [make_document(fake_session, project=project, title=f"P{i}") for i in range(4)]
    # The dominant paper holds the five best scores; without a cap it would
    # take five of the places.
    points = [point(dominant, 0.95 - 0.01 * j) for j in range(5)]
    points += [point(p, 0.6 - 0.01 * i) for i, p in enumerate(others)]
    world(index=FakeIndex(points))

    hits = await search_meaning(fake_session, "q")

    assert [h.document_id for h in hits].count(dominant.id) == PASSAGES_PER_PAPER
    assert [h.similarity for h in hits][:PASSAGES_PER_PAPER] == pytest.approx([0.95, 0.94, 0.93])
    assert len(hits) == PASSAGES_PER_PAPER + len(others)


async def test_ten_places_at_most(fake_session, world):
    project = make_project(fake_session)
    papers = [make_document(fake_session, project=project, title=f"P{i}") for i in range(12)]
    world(index=FakeIndex([point(p, 0.9 - 0.01 * i) for i, p in enumerate(papers)]))
    hits = await search_meaning(fake_session, "q")
    assert len(hits) == MAX_PASSAGES
    assert [h.similarity for h in hits] == sorted((h.similarity for h in hits), reverse=True)


async def test_a_paper_without_headings_has_no_section(fake_session, world):
    paper = make_document(fake_session)
    world(index=FakeIndex([point(paper, 0.6, locator="chunk 12")]))
    [hit] = await search_meaning(fake_session, "q")
    assert hit.section is None


async def test_a_long_passage_gets_a_trimmed_snippet_but_keeps_its_full_text(fake_session, world):
    paper = make_document(fake_session)
    long_text = " ".join(f"word{i}" for i in range(200))
    world(index=FakeIndex([point(paper, 0.6, text=long_text)]))
    [hit] = await search_meaning(fake_session, "q")
    assert hit.snippet.endswith("…") and len(hit.snippet) <= 241
    assert hit.snippet[:-1] in long_text and hit.snippet[:-1].split()[-1] in long_text.split()
    assert hit.text == long_text  # for finding its page (T005)


async def test_nothing_indexed_yet_is_no_results_not_an_error(fake_session, world):
    world(index=FakeIndex(exists=False))
    assert await search_meaning(fake_session, "q") == []


@pytest.mark.parametrize("provider", ["openai", "voyage"])
async def test_no_embedding_key_is_reported_without_calling_the_provider(
    fake_session, world, provider
):
    index, embeddings = world(provider=provider, key=None)
    with pytest.raises(MeaningUnavailable) as err:
        await search_meaning(fake_session, "q")
    assert err.value.code == "no_embedding_key"
    assert "Settings" in err.value.message
    assert embeddings.queries == [] and index.queries == []


async def test_a_provider_failure_is_reported(fake_session, world):
    index, _ = world(embeddings=FakeEmbeddings(error=RuntimeError("401 Unauthorized")))
    with pytest.raises(MeaningUnavailable) as err:
        await search_meaning(fake_session, "q")
    assert err.value.code == "provider_failed"
    assert index.queries == []


@pytest.mark.parametrize("step", ["exists", "query"])
async def test_an_unreachable_index_is_reported(fake_session, world, step):
    world(index=FakeIndex(error_on=step))
    with pytest.raises(MeaningUnavailable) as err:
        await search_meaning(fake_session, "q")
    assert err.value.code == "index_unavailable"


async def test_a_changed_embedding_model_is_reported_before_querying(fake_session, world):
    index, _ = world(index=FakeIndex(size=3072))  # the query vector has 3 dimensions
    with pytest.raises(MeaningUnavailable) as err:
        await search_meaning(fake_session, "q")
    assert err.value.code == "model_mismatch"
    assert index.queries == []
