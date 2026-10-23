"""Library categories and subcategories (specs/014-paper-library, User Story 3,
FR-007 to FR-009, T007)."""

import uuid

from sqlalchemy.exc import IntegrityError

from app.models.category import Category, PaperCategory
from app.models.document import Document
from app.models.project_paper import ProjectPaper
from tests.factories import make_document, make_project


def _category(fake_session, name, parent=None):
    category = Category(id=uuid.uuid4(), name=name, parent_id=parent.id if parent else None)
    fake_session.add(category)
    return category


def _file(fake_session, paper, *categories):
    for category in categories:
        fake_session.add(PaperCategory(document_id=paper.id, category_id=category.id))


def _filed(fake_session, paper):
    return {
        o.category_id
        for o in fake_session._objects.values()
        if isinstance(o, PaperCategory) and o.document_id == paper.id
    }


def _categories(fake_session):
    return [o for o in fake_session._objects.values() if isinstance(o, Category)]


async def _library(client):
    return (await client.get("/api/library")).json()


# --- Creating ---------------------------------------------------------------


async def test_a_category_and_a_subcategory_are_created(client, fake_session):
    response = await client.post("/api/categories", json={"name": "  Quantization\n "})
    assert response.status_code == 201
    parent = response.json()
    assert (parent["name"], parent["parent_id"], parent["paper_count"]) == (
        "Quantization",
        None,
        0,
    )

    response = await client.post(
        "/api/categories", json={"name": "Ternary", "parent_id": parent["id"]}
    )
    assert response.status_code == 201
    assert response.json()["parent_id"] == parent["id"]

    tree = [(c["name"], c["parent_id"]) for c in (await _library(client))["categories"]]
    assert tree == [("Quantization", None), ("Ternary", parent["id"])]


async def test_a_subcategory_cant_hold_subcategories(client, fake_session):
    top = _category(fake_session, "Quantization")
    sub = _category(fake_session, "Ternary", top)

    response = await client.post(
        "/api/categories", json={"name": "Deeper", "parent_id": str(sub.id)}
    )

    assert response.status_code == 422
    assert response.json()["error"] == "invalid_parent"
    assert len(_categories(fake_session)) == 2


async def test_an_unknown_parent_is_refused(client, fake_session):
    response = await client.post(
        "/api/categories", json={"name": "Orphan", "parent_id": str(uuid.uuid4())}
    )
    assert (response.status_code, response.json()["error"]) == (422, "invalid_parent")
    assert _categories(fake_session) == []


async def test_names_must_be_present_and_short(client, fake_session):
    for name in ("", "   ", "x" * 101):
        response = await client.post("/api/categories", json={"name": name})
        assert (response.status_code, response.json()["error"]) == (422, "invalid_name")
    assert (await client.post("/api/categories", json={"name": "x" * 100})).status_code == 201


# --- Names unique among siblings ----------------------------------------------


async def test_top_level_names_are_unique_ignoring_case(client, fake_session):
    _category(fake_session, "Quantization")

    response = await client.post("/api/categories", json={"name": "QUANTIZATION"})

    assert response.status_code == 422
    assert response.json() == {
        "error": "name_taken",
        "message": "There's already a category called “QUANTIZATION”.",
    }
    assert len(_categories(fake_session)) == 1


async def test_subcategory_names_are_unique_within_their_category_only(client, fake_session):
    quantization = _category(fake_session, "Quantization")
    pruning = _category(fake_session, "Pruning")
    _category(fake_session, "Ternary", quantization)

    clash = await client.post(
        "/api/categories", json={"name": "ternary", "parent_id": str(quantization.id)}
    )
    assert clash.status_code == 422
    assert clash.json()["message"] == ("“Quantization” already has a subcategory called “ternary”.")
    # The same name under another category, or at the top, is fine.
    elsewhere = await client.post(
        "/api/categories", json={"name": "Ternary", "parent_id": str(pruning.id)}
    )
    assert elsewhere.status_code == 201
    assert (await client.post("/api/categories", json={"name": "Ternary"})).status_code == 201


async def test_a_clash_the_database_catches_is_still_a_422(client, fake_session, monkeypatch):
    # Two requests at once both pass the check; the unique index refuses one.
    async def refuse():
        raise IntegrityError("INSERT", {}, Exception("category_top_level_name"))

    monkeypatch.setattr(fake_session, "commit", refuse)
    response = await client.post("/api/categories", json={"name": "Quantization"})
    assert (response.status_code, response.json()["error"]) == (422, "name_taken")


# --- Renaming -----------------------------------------------------------------


async def test_renaming_keeps_its_papers_and_checks_siblings(client, fake_session):
    quantization = _category(fake_session, "Quantization")
    ternary = _category(fake_session, "Ternary", quantization)
    _category(fake_session, "Binary", quantization)
    paper = make_document(fake_session)
    _file(fake_session, paper, ternary)

    response = await client.patch(f"/api/categories/{ternary.id}", json={"name": "Ternary nets"})
    assert response.status_code == 200
    assert (response.json()["name"], response.json()["paper_count"]) == ("Ternary nets", 1)
    assert _filed(fake_session, paper) == {ternary.id}

    clash = await client.patch(f"/api/categories/{ternary.id}", json={"name": "binary"})
    assert (clash.status_code, clash.json()["error"]) == (422, "name_taken")
    assert ternary.name == "Ternary nets"
    # A change of case to its own name is fine.
    same = await client.patch(f"/api/categories/{ternary.id}", json={"name": "TERNARY NETS"})
    assert same.status_code == 200
    # As is its parent's name: they aren't siblings.
    assert (
        await client.patch(f"/api/categories/{ternary.id}", json={"name": "Quantization"})
    ).status_code == 200


async def test_renaming_or_deleting_an_unknown_category_is_a_404(client):
    missing = uuid.uuid4()
    assert (await client.patch(f"/api/categories/{missing}", json={"name": "x"})).status_code == 404
    assert (await client.delete(f"/api/categories/{missing}")).status_code == 404


# --- Deleting -----------------------------------------------------------------


async def test_deleting_a_category_takes_its_subcategories_and_no_papers(client, fake_session):
    project = make_project(fake_session)
    quantization = _category(fake_session, "Quantization")
    ternary = _category(fake_session, "Ternary", quantization)
    reading = _category(fake_session, "Reading list")
    paper = make_document(fake_session, project)
    _file(fake_session, paper, quantization, ternary, reading)

    response = await client.delete(f"/api/categories/{quantization.id}")

    assert response.status_code == 204
    assert _categories(fake_session) == [reading]
    assert _filed(fake_session, paper) == {reading.id}
    assert await fake_session.get(Document, paper.id) is paper
    assert any(isinstance(o, ProjectPaper) for o in fake_session._objects.values())


async def test_deleting_a_subcategory_leaves_its_parent(client, fake_session):
    quantization = _category(fake_session, "Quantization")
    ternary = _category(fake_session, "Ternary", quantization)
    binary = _category(fake_session, "Binary", quantization)
    paper = make_document(fake_session)
    _file(fake_session, paper, ternary, binary)

    assert (await client.delete(f"/api/categories/{ternary.id}")).status_code == 204

    assert {c.id for c in _categories(fake_session)} == {quantization.id, binary.id}
    assert _filed(fake_session, paper) == {binary.id}


# --- Filing papers ------------------------------------------------------------


async def test_a_papers_categories_are_set_all_at_once(client, fake_session):
    quantization = _category(fake_session, "Quantization")
    ternary = _category(fake_session, "Ternary", quantization)
    reading = _category(fake_session, "Reading list")
    paper = make_document(fake_session)
    other = make_document(fake_session)
    _file(fake_session, paper, quantization)
    _file(fake_session, other, quantization)

    response = await client.put(
        f"/api/documents/{paper.id}/categories",
        json={"category_ids": [str(reading.id), str(ternary.id), str(reading.id)]},
    )

    assert response.status_code == 200
    # In the tree's order, each once.
    assert response.json()["category_ids"] == [str(ternary.id), str(reading.id)]
    assert _filed(fake_session, paper) == {ternary.id, reading.id}
    assert _filed(fake_session, other) == {quantization.id}

    await client.put(f"/api/documents/{paper.id}/categories", json={"category_ids": []})
    assert _filed(fake_session, paper) == set()
    assert (await _library(client))["unfiled"] == 1


async def test_setting_an_unknown_category_changes_nothing(client, fake_session):
    reading = _category(fake_session, "Reading list")
    paper = make_document(fake_session)
    _file(fake_session, paper, reading)

    response = await client.put(
        f"/api/documents/{paper.id}/categories", json={"category_ids": [str(uuid.uuid4())]}
    )

    assert (response.status_code, response.json()["error"]) == (422, "unknown_category")
    assert _filed(fake_session, paper) == {reading.id}
    missing = await client.put(
        f"/api/documents/{uuid.uuid4()}/categories", json={"category_ids": []}
    )
    assert missing.status_code == 404


async def test_papers_dropped_on_a_category_are_added_once(client, fake_session):
    quantization = _category(fake_session, "Quantization")
    ternary = _category(fake_session, "Ternary", quantization)
    reading = _category(fake_session, "Reading list")
    already, dropped = make_document(fake_session), make_document(fake_session)
    _file(fake_session, already, ternary, reading)
    original = fake_session._objects[(PaperCategory, (already.id, ternary.id))]

    response = await client.post(
        f"/api/categories/{ternary.id}/papers",
        json={"document_ids": [str(already.id), str(dropped.id), str(dropped.id)]},
    )

    assert response.status_code == 200
    assert (response.json()["id"], response.json()["paper_count"]) == (str(ternary.id), 2)
    assert _filed(fake_session, already) == {ternary.id, reading.id}  # nothing taken away
    assert _filed(fake_session, dropped) == {ternary.id}
    links = [o for o in fake_session._objects.values() if isinstance(o, PaperCategory)]
    assert len(links) == 3
    # Not added again: the database would refuse a second identical row.
    assert fake_session._objects[(PaperCategory, (already.id, ternary.id))] is original


async def test_dropping_an_unknown_paper_adds_nothing(client, fake_session):
    reading = _category(fake_session, "Reading list")
    paper = make_document(fake_session)

    response = await client.post(
        f"/api/categories/{reading.id}/papers",
        json={"document_ids": [str(paper.id), str(uuid.uuid4())]},
    )

    assert (response.status_code, response.json()["error"]) == (422, "unknown_paper")
    assert _filed(fake_session, paper) == set()
    gone = await client.post(f"/api/categories/{uuid.uuid4()}/papers", json={"document_ids": []})
    assert gone.status_code == 404


# --- Counts and Unfiled ---------------------------------------------------------


async def test_counts_include_subcategories_once_and_unfiled_counts_the_rest(client, fake_session):
    quantization = _category(fake_session, "Quantization")
    ternary = _category(fake_session, "Ternary", quantization)
    binary = _category(fake_session, "Binary", quantization)
    both, one, none = (make_document(fake_session) for _ in range(3))

    await client.post(
        f"/api/categories/{ternary.id}/papers", json={"document_ids": [str(both.id), str(one.id)]}
    )
    await client.put(
        f"/api/documents/{both.id}/categories",
        json={"category_ids": [str(quantization.id), str(ternary.id), str(binary.id)]},
    )

    counts = {c["name"]: c["paper_count"] for c in (await _library(client))["categories"]}
    assert counts == {"Quantization": 2, "Ternary": 2, "Binary": 1}
    library = await _library(client)
    assert library["unfiled"] == 1
    assert [p["category_ids"] for p in library["papers"] if p["id"] == str(none.id)] == [[]]
