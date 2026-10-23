"""Contract tests for GET/PUT /api/documents/{id}/highlights."""

import uuid


def _make_document(fake_session):
    from tests.factories import make_document

    return make_document(fake_session)


def _mark(page_number=1, color="teal", thickness=2):
    return {
        "id": str(uuid.uuid4()),
        "page_number": page_number,
        "boxes": [{"top": 0.2, "left": 0.1, "width": 0.4, "height": 0.03}],
        "color": color,
        "thickness": thickness,
    }


async def test_get_highlights_empty_for_new_document(client, fake_session):
    document = _make_document(fake_session)

    response = await client.get(f"/api/documents/{document.id}/highlights")

    assert response.status_code == 200
    assert response.json() == {"highlights": []}


async def test_get_highlights_returns_404_for_unknown_document(client):
    response = await client.get(f"/api/documents/{uuid.uuid4()}/highlights")
    assert response.status_code == 404


async def test_put_highlights_replaces_the_document_marks(client, fake_session):
    document = _make_document(fake_session)
    first = _mark(color="teal")
    second = _mark(color="yellow", page_number=2)

    created = await client.put(
        f"/api/documents/{document.id}/highlights",
        json={"highlights": [first]},
    )
    assert created.status_code == 200
    assert len(created.json()["highlights"]) == 1

    replaced = await client.put(
        f"/api/documents/{document.id}/highlights",
        json={"highlights": [second]},
    )
    assert replaced.status_code == 200
    body = replaced.json()["highlights"]
    assert len(body) == 1
    assert body[0]["color"] == "yellow"
    assert body[0]["page_number"] == 2

    loaded = await client.get(f"/api/documents/{document.id}/highlights")
    assert loaded.status_code == 200
    assert loaded.json()["highlights"][0]["id"] == second["id"]


async def test_put_highlights_can_clear_all_marks(client, fake_session):
    document = _make_document(fake_session)
    await client.put(
        f"/api/documents/{document.id}/highlights",
        json={"highlights": [_mark()]},
    )

    cleared = await client.put(f"/api/documents/{document.id}/highlights", json={"highlights": []})
    assert cleared.status_code == 200
    assert cleared.json() == {"highlights": []}


# --- The text a highlight marks (specs/014-paper-library, T013) ---------------


async def test_a_highlight_keeps_the_text_it_marks(client, fake_session):
    document = _make_document(fake_session)
    mark = {**_mark(), "text": "  Attention is\n  all you need. "}

    saved = await client.put(
        f"/api/documents/{document.id}/highlights", json={"highlights": [mark]}
    )

    assert saved.json()["highlights"][0]["text"] == "Attention is all you need."
    loaded = await client.get(f"/api/documents/{document.id}/highlights")
    assert loaded.json()["highlights"][0]["text"] == "Attention is all you need."


async def test_a_highlight_without_text_is_still_saved(client, fake_session):
    # Highlights from before the text was kept, sent back as they were loaded.
    document = _make_document(fake_session)
    older, blank = _mark(page_number=4), {**_mark(page_number=5), "text": "   "}

    await client.put(
        f"/api/documents/{document.id}/highlights", json={"highlights": [older, blank]}
    )

    loaded = (await client.get(f"/api/documents/{document.id}/highlights")).json()["highlights"]
    assert [(m["page_number"], m["text"]) for m in loaded] == [(4, None), (5, None)]


async def test_a_long_highlight_is_cut_for_listing(client, fake_session):
    from app.api.documents import MAX_HIGHLIGHT_TEXT

    document = _make_document(fake_session)
    mark = {**_mark(), "text": "word " * 1000}

    saved = await client.put(
        f"/api/documents/{document.id}/highlights", json={"highlights": [mark]}
    )

    text = saved.json()["highlights"][0]["text"]
    assert len(text) == MAX_HIGHLIGHT_TEXT
    assert text.endswith("…")
