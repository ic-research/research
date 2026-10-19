"""Changing the embedding model: confirmation, the background rebuild,
resume, cancel and instant switches (specs/013-bedrock-models, User Story 4,
T013). Through the real endpoints and job, on an in-memory Qdrant with fake
embedding models: no provider is called."""

import uuid

import pytest
from qdrant_client.models import Distance, PointStruct, VectorParams

from app.ingestion.rebuild import run_rebuild
from app.models.chunk_ref import ChunkRef
from app.models.document import IngestionStatus
from app.models.embedding_index import EmbeddingIndex, IndexStatus
from app.models.provider_settings import ProviderSettings
from app.search import indexes
from app.search import meaning as meaning_module
from tests.factories import make_document, make_project
from tests.integration.index_fakes import COHERE, TITAN

LARGE = "text-embedding-3-large"


@pytest.fixture
def desk(fake_session, world, monkeypatch):
    """Three ready papers with passages, saved settings with keys, and the
    original index adopted. Returns what tests need."""
    from app.api import embedding_settings

    fake_session.add(
        ProviderSettings(
            id=1,
            chat_provider="openai",
            chat_model_name="gpt-4o",
            embedding_provider="openai",
            embedding_model_name=LARGE,
            openai_api_key="sk-test-aaaaaaaa",
            bedrock_api_key="bedrock-test-key-0000",
            bedrock_region="ap-south-1",
        )
    )
    project = make_project(fake_session)
    papers = []
    for number, words in enumerate(
        ["Attention routes tokens.", "Ternary weights.", "Mixture of experts."]
    ):
        paper = make_document(fake_session, project, title=f"Paper {number}")
        for i in range(2):
            fake_session.add(
                ChunkRef(
                    id=uuid.uuid4(),
                    document_id=paper.id,
                    chunk_index=i,
                    text=f"{words} Part {i}.",
                    source_locator=f"p.{i + 1}",
                )
            )
        papers.append(paper)
    enqueued: list[uuid.UUID] = []

    async def enqueue(index_id):
        enqueued.append(index_id)

    monkeypatch.setattr(embedding_settings, "enqueue_rebuild", enqueue)
    return {"papers": papers, "enqueued": enqueued, "project": project}


async def _switch(client, model, provider="bedrock", confirm=False):
    return await client.post(
        "/api/settings/embeddings/switch",
        json={"provider": provider, "model": model, "confirm": confirm},
    )


async def _state(client):
    response = await client.get("/api/settings/embeddings")
    assert response.status_code == 200
    return response.json()


def _index(fake_session, model) -> EmbeddingIndex:
    return next(
        o
        for o in fake_session._objects.values()
        if isinstance(o, EmbeddingIndex) and o.model_name == model
    )


async def test_a_switch_asks_first_with_what_it_involves(client, fake_session, desk):
    before = await _state(client)
    assert before["active"]["model"] == LARGE
    assert (before["papers"], before["passages"]) == (3, 6)

    response = await _switch(client, TITAN)

    assert response.status_code == 409
    body = response.json()
    assert body["error"] == "confirm_reindex"
    assert (body["papers"], body["passages"]) == (3, 6)
    assert "bills" in body["message"] and TITAN in body["message"]
    after = await _state(client)
    assert after["active"]["model"] == LARGE
    assert after["building"] is None
    assert desk["enqueued"] == []


async def test_a_confirmed_switch_builds_then_takes_over(client, fake_session, world, desk):
    response = await _switch(client, TITAN, confirm=True)

    assert response.status_code == 202
    state = response.json()
    assert state["active"]["model"] == LARGE
    assert state["building"]["model"] == TITAN
    assert state["building"]["status"] == "building"
    assert (state["building"]["documents_done"], state["building"]["documents_total"]) == (0, 3)
    titan = _index(fake_session, TITAN)
    assert desk["enqueued"] == [titan.id]

    await run_rebuild(fake_session, titan.id)
    # The job's own process uses the new model next, before any request refreshes it.
    assert indexes.get_provider_runtime().embedding_model_name == TITAN

    refs = {str(o.id) for o in fake_session._objects.values() if isinstance(o, ChunkRef)}
    points = world["client"].scroll(titan.collection, with_vectors=True, limit=100)[0]
    assert {str(p.id) for p in points} == refs
    assert all(len(p.vector) == 4 for p in points)
    state = await _state(client)
    assert state["active"]["model"] == TITAN
    assert state["active"]["current"] is True
    assert (state["active"]["documents_done"], state["active"]["documents_total"]) == (3, 3)
    assert state["building"] is None
    old = next(i for i in state["indexes"] if i["model"] == LARGE)
    assert old["active"] is False and old["current"] is True
    # The saved settings follow the active index.
    row = await fake_session.get(ProviderSettings, 1)
    assert (row.embedding_provider, row.embedding_model_name) == ("bedrock", TITAN)


def _legacy_points(world, papers):
    client = world["client"]
    client.create_collection(
        "document_chunks", vectors_config=VectorParams(size=3, distance=Distance.COSINE)
    )
    client.upsert(
        "document_chunks",
        points=[
            PointStruct(
                id=str(uuid.uuid4()),
                vector=[1.0, 0.0, 0.0],
                payload={"document_id": str(paper.id), "text": f"Old index: {paper.title}."},
            )
            for paper in papers
        ],
    )


async def test_a_failed_build_keeps_the_old_index_and_resumes_where_it_stopped(
    client, fake_session, world, desk
):
    _legacy_points(world, desk["papers"])
    world["fail_on"][TITAN] = "Mixture"  # the third paper
    await _switch(client, TITAN, confirm=True)
    titan = _index(fake_session, TITAN)

    await run_rebuild(fake_session, titan.id)

    state = await _state(client)
    assert state["active"]["model"] == LARGE
    stopped = state["building"]
    assert stopped["status"] == "failed"
    assert (stopped["documents_done"], stopped["documents_total"]) == (2, 3)
    assert stopped["error"].startswith(f"Re-indexing (Bedrock · {TITAN}): ")
    # Search still answers from the old index.
    hits = await meaning_module.search_meaning(fake_session, "attention")
    assert hits and all(hit.snippet.startswith("Old index") for hit in hits)

    world["fail_on"].clear()
    titan_model = world["models"][("bedrock", TITAN)]
    embedded_before = list(titan_model.documents)
    response = await client.post(
        "/api/settings/embeddings/resume", json={"index_id": str(titan.id)}
    )
    assert response.status_code == 202
    assert desk["enqueued"] == [titan.id, titan.id]
    await run_rebuild(fake_session, titan.id)

    # Only the paper that was missing was embedded again.
    assert titan_model.documents[len(embedded_before) :] == [
        "Mixture of experts. Part 0.",
        "Mixture of experts. Part 1.",
    ]
    assert (await _state(client))["active"]["model"] == TITAN


async def test_search_uses_the_old_index_until_the_new_one_is_complete(
    client, fake_session, world, desk
):
    _legacy_points(world, desk["papers"])

    async def snippets():
        return [
            hit.snippet for hit in await meaning_module.search_meaning(fake_session, "attention")
        ]

    # Part way: the new index holds two of the three papers and is still building.
    world["fail_on"][TITAN] = "Mixture"
    await _switch(client, TITAN, confirm=True)
    titan = _index(fake_session, TITAN)
    await run_rebuild(fake_session, titan.id)
    titan.status = IndexStatus.BUILDING.value
    assert titan.documents_done == 2
    during = await snippets()
    assert during and all(snippet.startswith("Old index") for snippet in during)

    world["fail_on"].clear()
    await run_rebuild(fake_session, titan.id)
    after = await snippets()
    assert after and not any(snippet.startswith("Old index") for snippet in after)
    assert world["models"][("bedrock", TITAN)].queries == ["attention"]


async def test_switching_again_cancels_a_build_in_progress(client, fake_session, world, desk):
    await _switch(client, TITAN, confirm=True)
    titan = _index(fake_session, TITAN)
    response = await _switch(client, COHERE, confirm=True)
    assert response.status_code == 202
    assert titan.status == IndexStatus.CANCELLED.value

    await run_rebuild(fake_session, titan.id)
    assert ("bedrock", TITAN) not in world["models"]
    cohere = _index(fake_session, COHERE)
    await run_rebuild(fake_session, cohere.id)
    assert (await _state(client))["active"]["model"] == COHERE


async def test_a_cancel_during_a_build_stops_before_the_next_paper(
    client, fake_session, world, desk
):
    await _switch(client, TITAN, confirm=True)
    titan = _index(fake_session, TITAN)

    def cancel_once(model, texts):
        if model == TITAN and titan.status == IndexStatus.BUILDING.value:
            titan.status = IndexStatus.CANCELLED.value  # as another request would

    world["during_embed"] = cancel_once
    await run_rebuild(fake_session, titan.id)

    assert titan.documents_done == 1
    assert not titan.active
    assert (await _state(client))["active"]["model"] == LARGE


async def test_a_cancel_during_the_last_paper_still_stops_the_switch(
    client, fake_session, world, desk
):
    await _switch(client, TITAN, confirm=True)
    titan = _index(fake_session, TITAN)

    def cancel_on_last(model, texts):
        if model == TITAN and any("Mixture" in text for text in texts):
            titan.status = IndexStatus.CANCELLED.value

    world["during_embed"] = cancel_on_last
    await run_rebuild(fake_session, titan.id)

    assert titan.documents_done == 3
    assert not titan.active
    assert (await _state(client))["active"]["model"] == LARGE


async def test_switching_back_to_the_model_in_use_cancels_the_build(client, fake_session, desk):
    await _switch(client, TITAN, confirm=True)
    response = await _switch(client, LARGE, provider="openai")
    assert response.status_code == 200
    assert _index(fake_session, TITAN).status == IndexStatus.CANCELLED.value
    assert response.json()["active"]["model"] == LARGE


async def test_switching_back_to_a_current_index_is_instant(client, fake_session, desk):
    await _switch(client, TITAN, confirm=True)
    await run_rebuild(fake_session, _index(fake_session, TITAN).id)

    response = await _switch(client, LARGE, provider="openai")

    assert response.status_code == 200
    assert response.json()["active"]["model"] == LARGE
    assert desk["enqueued"] == [_index(fake_session, TITAN).id]  # no second build
    row = await fake_session.get(ProviderSettings, 1)
    assert row.embedding_model_name == LARGE


async def test_with_no_papers_a_switch_takes_effect_at_once(client, fake_session, desk):
    for paper in desk["papers"]:
        paper.ingestion_status = IngestionStatus.PROCESSING
    response = await _switch(client, TITAN)
    assert response.status_code == 200
    assert response.json()["active"]["model"] == TITAN
    assert desk["enqueued"] == []


async def test_a_paper_without_passages_is_counted_done(client, fake_session, desk):
    make_document(fake_session, desk["project"], title="Empty")
    await _switch(client, TITAN, confirm=True)
    titan = _index(fake_session, TITAN)
    await run_rebuild(fake_session, titan.id)
    assert (titan.documents_done, titan.documents_total) == (4, 4)
    assert titan.active


@pytest.mark.parametrize(
    "payload, status, error",
    [
        ({"provider": "ollama", "model": "nomic"}, 422, "invalid_provider"),
        ({"provider": "bedrock", "model": " "}, 422, "invalid_model"),
        ({"provider": "voyage", "model": "voyage-3"}, 422, "provider_not_ready"),
    ],
)
async def test_switches_that_cannot_happen_say_why(client, desk, payload, status, error):
    response = await client.post("/api/settings/embeddings/switch", json=payload)
    assert response.status_code == status
    assert response.json()["error"] == error


async def test_resume_needs_a_stopped_build(client, fake_session, desk):
    active = await indexes.active_index(fake_session)
    response = await client.post(
        "/api/settings/embeddings/resume", json={"index_id": str(active.id)}
    )
    assert response.status_code == 404
    await _switch(client, TITAN, confirm=True)
    titan = _index(fake_session, TITAN)
    response = await client.post(
        "/api/settings/embeddings/resume", json={"index_id": str(titan.id)}
    )
    assert response.status_code == 409
    assert response.json()["error"] == "not_stopped"


# --- Saving settings can't skip the confirmation ------------------------------------


async def test_a_settings_save_that_changes_the_model_is_refused_while_papers_need_it(
    client, fake_session, desk
):
    response = await client.put(
        "/api/settings/providers", json={"embedding_model_name": "text-embedding-3-small"}
    )
    assert response.status_code == 409
    assert response.json()["error"] == "reindex_required"
    assert response.json()["papers"] == 3
    row = await fake_session.get(ProviderSettings, 1)
    assert row.embedding_model_name == LARGE
    assert (await _state(client))["active"]["model"] == LARGE


async def test_a_settings_save_that_changes_the_model_with_no_papers_switches(
    client, fake_session, desk
):
    for paper in desk["papers"]:
        paper.ingestion_status = IngestionStatus.FAILED
    response = await client.put(
        "/api/settings/providers", json={"embedding_model_name": "text-embedding-3-small"}
    )
    assert response.status_code == 200, response.text
    assert response.json()["embedding_model_name"] == "text-embedding-3-small"
    assert (await _state(client))["active"]["model"] == "text-embedding-3-small"


async def test_a_settings_save_with_the_same_model_is_fine(client, desk):
    response = await client.put(
        "/api/settings/providers",
        json={"embedding_provider": "openai", "embedding_model_name": LARGE},
    )
    assert response.status_code == 200
