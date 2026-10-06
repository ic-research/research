"""The fields author-year citations rest on (specs/011-author-year-citations,
T002): a paper's authors and year, and an article's citation style, with
the defaults every existing paper and article gets."""

from datetime import UTC, datetime

import pytest
from pydantic import ValidationError

from app.models.article import Article
from app.models.schemas import Author
from tests.factories import make_document, make_project

VASWANI = [
    {"family": "Vaswani", "given": "Ashish"},
    {"family": "Shazeer", "given": "Noam"},
]


async def test_an_uploaded_paper_has_unknown_authors_and_year(client, fake_session):
    project = make_project(fake_session)
    make_document(fake_session, project)

    response = await client.get(f"/api/projects/{project.id}/documents")

    assert response.status_code == 200
    [paper] = response.json()
    # Unknown (None), not "none listed" ([]): the difference decides whether
    # an older import is looked up (plan.md, decision 1).
    assert paper["authors"] is None
    assert paper["year"] is None


async def test_stored_authors_and_year_are_listed_in_order(client, fake_session):
    project = make_project(fake_session)
    make_document(
        fake_session,
        project,
        authors=[*VASWANI, {"name": "Google Brain"}],
        year=2017,
    )

    response = await client.get(f"/api/projects/{project.id}/documents")

    [paper] = response.json()
    assert paper["year"] == 2017
    assert [(a["family"], a["given"], a["name"]) for a in paper["authors"]] == [
        ("Vaswani", "Ashish", None),
        ("Shazeer", "Noam", None),
        (None, None, "Google Brain"),
    ]


async def test_looked_up_with_no_authors_stays_an_empty_list(client, fake_session):
    project = make_project(fake_session)
    make_document(fake_session, project, authors=[], year=2021)

    [paper] = (await client.get(f"/api/projects/{project.id}/documents")).json()

    assert paper["authors"] == []
    assert paper["year"] == 2021


async def test_a_new_article_uses_numbered_citations(client, fake_session):
    project = make_project(fake_session)

    response = await client.get(f"/api/projects/{project.id}/article")

    assert response.status_code == 200
    assert response.json()["citation_style"] == "numbered"


async def test_an_articles_saved_style_is_returned(client, fake_session):
    project = make_project(fake_session)
    fake_session.add(
        Article(
            project_id=project.id,
            title="",
            content="",
            citation_style="author_year",
            updated_at=datetime.now(UTC),
        )
    )

    response = await client.get(f"/api/projects/{project.id}/article")

    assert response.json()["citation_style"] == "author_year"


@pytest.mark.parametrize(
    "author",
    [
        {"family": "Vaswani", "given": "Ashish"},
        {"family": "Plato"},  # no given names
        {"name": "Belle II Collaboration"},
    ],
)
def test_an_author_is_a_person_or_an_organization(author):
    assert Author(**author).model_dump(exclude_none=True) == author


@pytest.mark.parametrize(
    "author",
    [
        {},
        {"given": "Ashish"},  # given names alone
        {"family": "", "given": "Ashish"},
        {"family": "Vaswani", "name": "Google Brain"},  # both
        {"name": "Google Brain", "given": "Research"},
    ],
)
def test_an_author_must_be_exactly_one_kind(author):
    with pytest.raises(ValidationError):
        Author(**author)
