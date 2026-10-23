"""Contract tests for GET /api/search (specs/010-cross-project-search, T006).
The real pipeline runs end to end: word search, meaning search with a fake
embedding provider and vector index (reused from the unit tests), page
finding on PDFs stored in a temporary folder, and grouping."""

import uuid
from types import SimpleNamespace

import fitz
import pytest

from app.models.article import Article
from app.models.note import Note
from app.search import meaning as meaning_module
from app.search import pages as pages_module
from tests.factories import make_document, make_project
from tests.unit.test_search_meaning import FakeEmbeddings, FakeIndex, point

BODY = "Routing collapse happens when a few experts receive almost every token"


@pytest.fixture
def search_world(monkeypatch, tmp_path):
    """Fake provider + index for meaning search, a temporary document store,
    and a recorder for provider-settings refreshes."""
    from app.api import documents as documents_module
    from app.api import search as search_module

    monkeypatch.setattr(documents_module, "_ORIGINALS_DIR", tmp_path)
    pages_module._page_texts.cache_clear()
    refreshes: list[bool] = []

    async def fake_refresh(session):
        refreshes.append(True)

    monkeypatch.setattr(search_module, "refresh_provider_runtime", fake_refresh)

    def install(points=(), embeddings=None, index=None, key="sk-test"):
        embeddings = embeddings or FakeEmbeddings()
        index = index or FakeIndex(points)
        monkeypatch.setattr(meaning_module, "build_embeddings", lambda provider, model: embeddings)
        monkeypatch.setattr(meaning_module, "get_qdrant_client", lambda: index)
        monkeypatch.setattr(
            meaning_module,
            "get_provider_runtime",
            lambda: SimpleNamespace(embedding_provider="openai", openai_api_key=key),
        )

        async def active(session):
            # The active embedding index (specs/013-bedrock-models).
            return SimpleNamespace(
                collection="document_chunks",
                similarity_cutoff=0.3,
                provider="openai",
                model_name="text-embedding-3-large",
            )

        monkeypatch.setattr(meaning_module, "active_index", active)
        return SimpleNamespace(embeddings=embeddings, index=index, refreshes=refreshes)

    def store_pdf(document, page_texts):
        path = documents_module.original_file_path(document.id, document.source_filename)
        path.parent.mkdir(parents=True, exist_ok=True)
        doc = fitz.open()
        for text in page_texts:
            doc.new_page().insert_textbox(fitz.Rect(72, 72, 520, 760), text, fontsize=11)
        doc.save(path)
        doc.close()

    return SimpleNamespace(install=install, store_pdf=store_pdf)


async def get(client, q, meaning=False):
    response = await client.get("/api/search", params={"q": q, "meaning": str(meaning).lower()})
    assert response.status_code == 200
    return response.json()


def group_titles(body):
    return [group["project"]["title"] if group["project"] else "Library" for group in body["groups"]]


async def test_groups_are_ordered_by_their_best_result(client, fake_session, search_world):
    make_project(fake_session, title="Routing experiments")  # project title
    by_paper = make_project(fake_session, title="Zeta")
    make_document(fake_session, project=by_paper, title="On routing in MoE")  # paper title
    by_note = make_project(fake_session, title="Alpha")
    fake_session.add(Note(project_id=by_note.id, content="remember routing"))  # note
    # Named so alphabetical order (Xray, Yankee) disagrees with similarity.
    weak = make_project(fake_session, title="Xray")
    strong = make_project(fake_session, title="Yankee")
    weak_paper = make_document(fake_session, project=weak, title="W")
    strong_paper = make_document(fake_session, project=strong, title="S")
    search_world.install([point(weak_paper, 0.55), point(strong_paper, 0.81)])

    body = await get(client, "routing", meaning=True)

    # Papers and passages are the library's (specs/014-paper-library): one
    # group, ranked by its best result, a paper-title match.
    assert group_titles(body) == [
        "Routing experiments",  # project title match
        "Library",  # a paper title match, then passages
        "Alpha",  # note match
    ]
    library = next(g for g in body["groups"] if g["project"] is None)
    assert [r["kind"] for r in library["results"]] == ["paper", "passage", "passage"]
    assert [r["title"] for r in library["results"][1:]] == ["S", "W"]  # by similarity
    assert body["meaning"] == {"ran": True, "error": None}


async def test_passages_alone_rank_the_library_group_last(client, fake_session, search_world):
    make_project(fake_session, title="Routing experiments")
    paper = make_document(fake_session, project=make_project(fake_session, title="Zeta"), title="W")
    search_world.install([point(paper, 0.55)])

    assert group_titles(await get(client, "routing", meaning=True)) == [
        "Routing experiments",
        "Library",
    ]


async def test_within_a_group_word_matches_come_before_passages(client, fake_session, search_world):
    project = make_project(fake_session, title="Routing notes")
    paper = make_document(fake_session, project=project, title="Routing paper")
    fake_session.add(Note(project_id=project.id, content="routing again"))
    fake_session.add(Article(project_id=project.id, title="Draft", content="<p>routing</p>"))
    search_world.install([point(paper, 0.5), point(paper, 0.7)])

    project_group, library = (await get(client, "routing", meaning=True))["groups"]

    assert [r["kind"] for r in project_group["results"]] == ["project", "note", "draft"]
    # The library's word matches come before its passages, best first.
    assert [r["kind"] for r in library["results"]] == ["paper", "passage", "passage"]
    passages = [r["similarity"] for r in library["results"] if r["kind"] == "passage"]
    assert passages == [0.7, 0.5]


async def test_typing_never_embeds_or_loads_provider_settings(client, fake_session, search_world):
    make_project(fake_session, title="Routing")
    world = search_world.install()

    body = await get(client, "routing")  # meaning=false

    assert group_titles(body) == ["Routing"]
    assert body["meaning"] == {"ran": False, "error": None}
    assert world.embeddings.queries == [] and world.index.queries == []
    assert world.refreshes == []


async def test_a_passage_comes_with_its_page_and_section(client, fake_session, search_world):
    project = make_project(fake_session, title="Papers")
    paper = make_document(fake_session, project=project, title="MoE", source_filename="moe.pdf")
    search_world.store_pdf(paper, ["Cover page", "Background", f"{BODY}, which wastes capacity."])
    world = search_world.install(
        [point(paper, 0.72, text=BODY, locator="**2. Method** > **2.3. Load balancing**")]
    )

    [group] = (await get(client, "why do experts get starved", meaning=True))["groups"]
    [passage] = group["results"]

    assert passage["kind"] == "passage"
    assert (passage["page"], passage["section"]) == (3, "2.3. Load balancing")
    assert passage["document_id"] == str(paper.id) and passage["title"] == "MoE"
    assert passage["highlights"] == []  # a meaning match, not a word match
    assert world.embeddings.queries == ["why do experts get starved"]
    assert world.refreshes == [True]  # Settings overrides loaded for the embedding call


async def test_a_passage_whose_page_cant_be_found_still_has_its_section(
    client, fake_session, search_world
):
    project = make_project(fake_session, title="Papers")
    docx = make_document(fake_session, project=project, title="Word", source_filename="w.docx")
    search_world.install([point(docx, 0.7, text=BODY, locator="**Results**")])

    [group] = (await get(client, "starved experts", meaning=True))["groups"]
    assert (group["results"][0]["page"], group["results"][0]["section"]) == (None, "Results")


@pytest.mark.parametrize(
    "setup, code",
    [
        ({"key": None}, "no_embedding_key"),
        ({"embeddings": FakeEmbeddings(error=RuntimeError("401"))}, "provider_failed"),
        ({"index": FakeIndex(error_on="query")}, "index_unavailable"),
        ({"index": FakeIndex(size=3072)}, "model_mismatch"),
    ],
)
async def test_a_meaning_failure_still_returns_word_results(
    client, fake_session, search_world, setup, code
):
    make_project(fake_session, title="Routing project")
    search_world.install(**setup)

    body = await get(client, "routing", meaning=True)

    assert group_titles(body) == ["Routing project"]
    assert body["meaning"]["ran"] is False
    assert body["meaning"]["error"]["code"] == code
    assert body["meaning"]["error"]["message"]


async def test_deleted_papers_never_appear(client, fake_session, search_world):
    project = make_project(fake_session, title="Kept")
    paper = make_document(fake_session, project=project, title="Kept paper")
    search_world.install([point(uuid.uuid4(), 0.95), point(paper, 0.6)])

    body = await get(client, "routing", meaning=True)

    [group] = body["groups"]
    assert [r["document_id"] for r in group["results"]] == [str(paper.id)]


async def test_more_papers_is_reported_on_the_group(client, fake_session, search_world):
    project = make_project(fake_session, title="Library")
    for i in range(8):
        make_document(fake_session, project=project, title=f"Routing {i}")
    search_world.install()

    [group] = (await get(client, "routing"))["groups"]
    assert [r["kind"] for r in group["results"]].count("paper") == 5
    assert group["more_papers"] == 3


@pytest.mark.parametrize("q", ["", " ", "a"])
async def test_a_short_query_searches_nothing_even_with_meaning(
    client, fake_session, search_world, q
):
    make_project(fake_session, title="a")
    world = search_world.install()
    body = await get(client, q, meaning=True)
    assert body["groups"] == [] and body["meaning"] == {"ran": False, "error": None}
    assert world.embeddings.queries == []


async def test_the_query_is_trimmed_and_capped(client, fake_session, search_world):
    world = search_world.install()
    body = await get(client, "  routing   collapse  " + "x" * 1000, meaning=True)
    assert body["query"].startswith("routing collapse x")
    assert len(body["query"]) == 300
    assert world.embeddings.queries == [body["query"]]


async def test_nothing_close_in_meaning_is_ran_with_no_passages(client, fake_session, search_world):
    make_project(fake_session, title="Quantization")
    search_world.install([])  # everything was below the threshold
    body = await get(client, "diffusion models", meaning=True)
    assert body["groups"] == []
    assert body["meaning"] == {"ran": True, "error": None}
