"""Grouping and ordering search results (specs/010-cross-project-search,
FR-006).

Results are grouped by project. Groups are ranked by their best result on one
scale across kinds: a project-title match first, then a paper-title
match, then a note or draft match, then passages by similarity. Exact word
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


def group_results(
    project_titles: Mapping[uuid.UUID, str],
    words: WordResults,
    passages: list[PassageHit],
) -> list[SearchGroupRead]:
    word_hits: dict[uuid.UUID, list] = {}
    for hit in words.hits:
        word_hits.setdefault(hit.project_id, []).append(hit)
    passage_hits: dict[uuid.UUID, list[PassageHit]] = {}
    for hit in passages:
        passage_hits.setdefault(hit.project_id, []).append(hit)

    groups = []
    for project_id in word_hits.keys() | passage_hits.keys():
        if project_id not in project_titles:
            continue  # only projects that exist (FR-005)
        mine = sorted(word_hits.get(project_id, []), key=lambda h: KIND_RANK[h.kind])
        near = sorted(passage_hits.get(project_id, []), key=lambda h: h.similarity, reverse=True)
        best_rank = KIND_RANK[mine[0].kind] if mine else KIND_RANK["passage"]
        best_similarity = near[0].similarity if near and not mine else 0.0
        title = project_titles[project_id]
        rank = (best_rank, -best_similarity, title.casefold(), str(project_id))
        results = [_word_result(h) for h in mine] + [_passage_result(h) for h in near]
        group = SearchGroupRead(
            project=SearchProjectRead(id=project_id, title=title),
            results=results,
            more_papers=words.more_papers.get(project_id, 0),
        )
        groups.append((rank, group))
    return [group for _, group in sorted(groups, key=lambda item: item[0])]
