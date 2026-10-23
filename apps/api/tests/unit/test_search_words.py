"""Tests for app.search.words.search_words (specs/010-cross-project-search,
T003): word search over project titles, paper titles, notes, and drafts
across all projects."""

from datetime import UTC, datetime, timedelta

import pytest

from app.models.article import Article
from app.models.note import Note
from app.search.words import PAPERS_SHOWN, search_words
from tests.factories import make_document, make_project


def highlighted(hit):
    return [hit.snippet[s:e] for s, e in hit.highlights]


def hits_of(results, kind):
    return [hit for hit in results.hits if hit.kind == kind]


async def test_each_kind_is_found_across_projects(fake_session):
    alpha = make_project(fake_session, title="Routing studies")
    beta = make_project(fake_session, title="Quantization")
    gamma = make_project(fake_session, title="Scratch")
    paper = make_document(fake_session, project=beta, title="Expert routing at scale")
    fake_session.add(
        Note(project_id=gamma.id, content="Remember: routing collapse comes from the aux loss.")
    )
    fake_session.add(
        Article(project_id=alpha.id, title="Draft", content="<p>On <strong>routing</strong></p>")
    )

    results = await search_words(fake_session, "routing")

    found = {(hit.kind, hit.project_id): hit for hit in results.hits}
    # A paper belongs to the library, not a project (specs/014-paper-library).
    assert set(found) == {
        ("project", alpha.id),
        ("paper", None),
        ("note", gamma.id),
        ("draft", alpha.id),
    }
    assert found[("paper", None)].document_id == paper.id
    assert found[("paper", None)].title == "Expert routing at scale"
    assert highlighted(found[("note", gamma.id)]) == ["routing"]
    assert found[("draft", alpha.id)].title == "Draft"


async def test_matching_is_case_insensitive(fake_session):
    project = make_project(fake_session, title="MIXTURE of Experts")
    results = await search_words(fake_session, "mixture")
    assert [hit.project_id for hit in results.hits] == [project.id]
    assert highlighted(results.hits[0]) == ["MIXTURE"]


@pytest.mark.parametrize("query", ["", " ", "a", " a ", "\n"])
async def test_a_query_under_two_characters_searches_nothing(fake_session, query):
    make_project(fake_session, title="a a a")
    assert (await search_words(fake_session, query)).hits == []


async def test_a_two_character_query_is_searched(fake_session):
    make_project(fake_session, title="LLM quantization")
    assert len((await search_words(fake_session, "LL")).hits) == 1


async def test_paper_matches_are_capped_newest_first(fake_session):
    project = make_project(fake_session, title="Library")
    start = datetime(2026, 1, 1, tzinfo=UTC)
    papers = [
        make_document(
            fake_session,
            project=project,
            title=f"Routing paper {i}",
            created_at=start + timedelta(days=i),
        )
        for i in range(PAPERS_SHOWN + 3)
    ]

    results = await search_words(fake_session, "routing")

    shown = [hit.document_id for hit in hits_of(results, "paper")]
    newest = [p.id for p in sorted(papers, key=lambda p: p.created_at, reverse=True)]
    assert shown == newest[:PAPERS_SHOWN]
    assert results.more_papers == 3


async def test_the_cap_is_across_the_library(fake_session):
    one = make_project(fake_session, title="One")
    two = make_project(fake_session, title="Two")
    for project in (one, two):
        for i in range(PAPERS_SHOWN):
            make_document(fake_session, project=project, title=f"Routing {i}")
    results = await search_words(fake_session, "routing")
    assert len(hits_of(results, "paper")) == PAPERS_SHOWN
    assert results.more_papers == PAPERS_SHOWN


async def test_a_paper_in_two_projects_is_found_once_and_one_in_none_is_found(fake_session):
    from app.models.project_paper import ProjectPaper

    one = make_project(fake_session, title="One")
    two = make_project(fake_session, title="Two")
    shared = make_document(fake_session, project=one, title="Routing, shared")
    fake_session.add(ProjectPaper(project_id=two.id, document_id=shared.id))
    alone = make_document(fake_session, project=one, title="Routing, library only")
    for row in [o for o in fake_session._objects.values() if isinstance(o, ProjectPaper)]:
        if row.document_id == alone.id:
            await fake_session.delete(row)

    results = await search_words(fake_session, "routing")

    found = [hit.document_id for hit in hits_of(results, "paper")]
    assert sorted(found, key=str) == sorted([shared.id, alone.id], key=str)


async def test_a_note_is_one_result_counting_every_match(fake_session):
    project = make_project(fake_session, title="Notes project")
    fake_session.add(Note(project_id=project.id, content="routing, routing and more routing"))
    [note] = hits_of(await search_words(fake_session, "routing"), "note")
    assert note.match_count == 3


async def test_empty_notes_and_drafts_are_skipped(fake_session):
    project = make_project(fake_session, title="Empty")
    fake_session.add(Note(project_id=project.id, content="   "))
    fake_session.add(Article(project_id=project.id, title="", content=""))
    assert (await search_words(fake_session, "em")).hits[0].kind == "project"
    assert len((await search_words(fake_session, "em")).hits) == 1


async def test_a_draft_matches_on_its_title_or_its_text_but_never_its_markup(fake_session):
    by_title = make_project(fake_session, title="P1")
    by_text = make_project(fake_session, title="P2")
    fake_session.add(Article(project_id=by_title.id, title="Sparse experts", content="<p>Body</p>"))
    fake_session.add(
        Article(
            project_id=by_text.id,
            title="Untitled",
            content='<p>Dense <span class="citation" data-citation="1">[1]</span> models</p>',
        )
    )

    assert [h.project_id for h in hits_of(await search_words(fake_session, "sparse"), "draft")] == [
        by_title.id
    ]
    assert [h.project_id for h in hits_of(await search_words(fake_session, "dense"), "draft")] == [
        by_text.id
    ]
    for markup in ("span", "citation", "data-citation", "<p>"):
        assert hits_of(await search_words(fake_session, markup), "draft") == [], markup


async def test_a_note_match_spanning_markdown_is_found(fake_session):
    project = make_project(fake_session, title="P")
    fake_session.add(Note(project_id=project.id, content="The **routing** collapse issue"))
    [note] = hits_of(await search_words(fake_session, "routing collapse"), "note")
    assert highlighted(note) == ["routing collapse"]


async def test_nothing_matches_is_empty(fake_session):
    make_project(fake_session, title="Quantization")
    results = await search_words(fake_session, "diffusion")
    assert results.hits == [] and results.more_papers == 0
