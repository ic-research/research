"""Grouping and ordering search results (specs/010-cross-project-search,
FR-006).

Project, note and draft matches are grouped by project; papers and passages
form one Library group, each paper once, since a paper can be in several
projects or none (specs/014-paper-library). Groups are ranked by their best
result on one scale across kinds: a project-title match first, then a
paper-title match, then a note or draft match, then passages by similarity. Exact word
matches outrank "close in meaning". Project title breaks ties, so the order
is stable. Within a group, word matches come before passages, and passages
are best first.
"""

from __future__ import annotations

import uuid
from collections.abc import Mapping

from app.models.schemas import SearchGroupRead, SearchProjectRead, SearchResultRead
from app.search.meaning import PassageHit
from app.search.words import WordResults

KIND_RANK = {"project": 0, "paper": 1, "note": 2, "draft": 2, "passage": 3}


def _word_result(hit) -> SearchResultRead:
    return SearchResultRead(
        kind=hit.kind,
        snippet=hit.snippet,
        highlights=hit.highlights,
        match_count=hit.match_count,
        document_id=hit.document_id,
        title=hit.title,
    )


def _passage_result(hit: PassageHit) -> SearchResultRead:
    return SearchResultRead(
        kind="passage",
        snippet=hit.snippet,
        document_id=hit.document_id,
        title=hit.title,
        section=hit.section,
        page=hit.page,
        similarity=round(hit.similarity, 4),
    )


LIBRARY_TITLE = "Library"


def group_results(
    project_titles: Mapping[uuid.UUID, str],
    words: WordResults,
    passages: list[PassageHit],
) -> list[SearchGroupRead]:
    """Projects' groups for project, note and draft matches, and one Library
    group for papers and passages (specs/014-paper-library), all ranked on
    the same scale."""
    word_hits: dict[uuid.UUID | None, list] = {}
    for hit in words.hits:
        word_hits.setdefault(hit.project_id, []).append(hit)

    groups = []
    for project_id, hits in word_hits.items():
        if project_id is None or project_id not in project_titles:
            continue  # the library's, below; or a project that's gone (FR-005)
        mine = sorted(hits, key=lambda h: KIND_RANK[h.kind])
        title = project_titles[project_id]
        rank = (KIND_RANK[mine[0].kind], 0.0, title.casefold(), str(project_id))
        group = SearchGroupRead(
            project=SearchProjectRead(id=project_id, title=title),
            results=[_word_result(h) for h in mine],
        )
        groups.append((rank, group))

    papers = word_hits.get(None, [])
    near = sorted(passages, key=lambda h: h.similarity, reverse=True)
    if papers or near:
        best_rank = KIND_RANK["paper"] if papers else KIND_RANK["passage"]
        best_similarity = near[0].similarity if near and not papers else 0.0
        rank = (best_rank, -best_similarity, LIBRARY_TITLE.casefold(), "")
        group = SearchGroupRead(
            project=None,
            results=[_word_result(h) for h in papers] + [_passage_result(h) for h in near],
            more_papers=words.more_papers,
        )
        groups.append((rank, group))
    return [group for _, group in sorted(groups, key=lambda item: item[0])]
