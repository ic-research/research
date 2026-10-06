"""PATCH /api/documents/{id} as "Edit details": a paper's title, authors
and year, set by hand (specs/011-author-year-citations, T008, FR-008)."""

from datetime import UTC, datetime

import pytest

from tests.factories import make_document

VASWANI = [{"family": "Vaswani", "given": "Ashish"}, {"family": "Shazeer", "given": "Noam"}]


async def patch(client, document, **fields):
    return await client.patch(f"/api/documents/{document.id}", json=fields)


async def test_authors_and_year_can_be_set_on_an_uploaded_paper(client, fake_session):
    document = make_document(fake_session, title="Attention Is All You Need")

    response = await patch(
        client, document, authors=[*VASWANI, {"name": "Google Brain"}], year=2017
    )

    assert response.status_code == 200
    assert document.authors == [*VASWANI, {"name": "Google Brain"}]
    assert document.year == 2017
    assert document.title == "Attention Is All You Need"  # not sent, not changed
    body = response.json()
    assert body["year"] == 2017
    assert [a["family"] or a["name"] for a in body["authors"]] == [
        "Vaswani",
        "Shazeer",
        "Google Brain",
    ]


async def test_each_field_changes_alone(client, fake_session):
    document = make_document(fake_session, title="Old", authors=VASWANI, year=2017)

    await patch(client, document, title="New title")
    assert (document.title, document.authors, document.year) == ("New title", VASWANI, 2017)

    await patch(client, document, year=2018)
    assert (document.title, document.authors, document.year) == ("New title", VASWANI, 2018)

    await patch(client, document, authors=[{"family": "Ng"}])
    assert (document.title, document.authors, document.year) == (
        "New title",
        [{"family": "Ng"}],
        2018,
    )


async def test_the_year_can_be_cleared(client, fake_session):
    document = make_document(fake_session, authors=VASWANI, year=2017)

    response = await patch(client, document, year=None)

    assert response.status_code == 200
    assert document.year is None
    assert document.authors == VASWANI


@pytest.mark.parametrize("cleared", [[], None])
async def test_clearing_authors_by_hand_is_none_listed_not_unknown(client, fake_session, cleared):
    # [] keeps an automatic lookup (T007) from overwriting the researcher.
    document = make_document(fake_session, doi="10.1/x", authors=VASWANI, year=2017)

    response = await patch(client, document, authors=cleared)

    assert response.status_code == 200
    assert document.authors == []


async def test_names_are_tidied_and_empty_given_names_dropped(client, fake_session):
    document = make_document(fake_session)

    await patch(
        client,
        document,
        authors=[
            {"family": "  van   Gool ", "given": " Sam  "},
            {"family": "Plato", "given": "   "},
            {"name": " World  Health Organization "},
        ],
    )

    assert document.authors == [
        {"family": "van Gool", "given": "Sam"},
        {"family": "Plato"},
        {"name": "World Health Organization"},
    ]


async def test_a_rename_still_works_as_before(client, fake_session):
    document = make_document(fake_session, title="Old", authors=VASWANI, year=2017)

    response = await patch(client, document, title="  Renamed  ")

    assert response.status_code == 200
    assert response.json()["title"] == "Renamed"
    assert (document.authors, document.year) == (VASWANI, 2017)


async def test_an_empty_patch_changes_nothing(client, fake_session):
    document = make_document(fake_session, title="Same", authors=VASWANI, year=2017)

    response = await patch(client, document)

    assert response.status_code == 200
    assert (document.title, document.authors, document.year) == ("Same", VASWANI, 2017)


# Validation: the usual {"error", "message"}, and nothing saved ------------------


@pytest.mark.parametrize(
    "fields, error",
    [
        ({"title": "   "}, "invalid_title"),
        ({"title": None}, "invalid_title"),
        ({"title": "x" * 201}, "invalid_title"),
        ({"year": 999}, "invalid_year"),
        ({"year": datetime.now(UTC).year + 2}, "invalid_year"),
        ({"authors": [{"given": "Ashish"}]}, "invalid_authors"),
        ({"authors": [{"family": "Vaswani", "name": "Google Brain"}]}, "invalid_authors"),
        ({"authors": [{"family": "   "}]}, "invalid_authors"),
        ({"authors": ["Ashish Vaswani"]}, "invalid_authors"),
        ({"authors": [{"family": "x" * 301}]}, "invalid_authors"),
        ({"authors": [{"family": "Ng"}] * 2001}, "invalid_authors"),
        # One bad field fails the whole edit: the good ones aren't saved either.
        ({"title": "New", "year": 999}, "invalid_year"),
        ({"year": 2020, "authors": [{"given": "Only given"}]}, "invalid_authors"),
    ],
)
async def test_invalid_details_are_rejected_and_nothing_changes(
    client, fake_session, fields, error
):
    document = make_document(fake_session, title="Kept", authors=VASWANI, year=2017)

    response = await patch(client, document, **fields)

    assert response.status_code == 422
    assert response.json()["error"] == error
    assert response.json()["message"]
    assert (document.title, document.authors, document.year) == ("Kept", VASWANI, 2017)


@pytest.mark.parametrize("year", [1000, datetime.now(UTC).year + 1])
async def test_the_year_limits_are_inclusive(client, fake_session, year):
    document = make_document(fake_session)
    assert (await patch(client, document, year=year)).status_code == 200
    assert document.year == year


async def test_the_most_authors_allowed_and_the_longest_name(client, fake_session):
    document = make_document(fake_session)
    response = await patch(
        client, document, authors=[{"family": "x" * 300}] + [{"family": "Ng"}] * 1999
    )
    assert response.status_code == 200
    assert len(document.authors) == 2000
