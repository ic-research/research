"""Word search across every project (specs/010-cross-project-search,
FR-002): project titles, paper titles, notes, and article drafts.

Rows are loaded and matched in Python, like every other lookup in this
codebase (app/api/lookups.py: the test session ignores SQL WHERE). A
single researcher's library is a few dozen rows, well within "feels
immediate" (SC-002); see plan.md "Complexity Tracking" for when to move
this into Postgres.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Literal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.lookups import project_ids_by_document
from app.models.article import Article
from app.models.document import Document
from app.models.note import Note
from app.models.project import Project
from app.search.text import match_text

MIN_QUERY_LENGTH = 2
PAPERS_PER_PROJECT = 5

WordKind = Literal["project", "paper", "note", "draft"]


@dataclass(frozen=True)
class WordHit:
    kind: WordKind
    project_id: uuid.UUID
    snippet: str
    highlights: list[tuple[int, int]]
    match_count: int
    # A paper's id and title, or a draft's title.
    document_id: uuid.UUID | None = None
    title: str | None = None


@dataclass
class WordResults:
    hits: list[WordHit] = field(default_factory=list)
    # Paper-title matches beyond PAPERS_PER_PROJECT, per project.
    more_papers: dict[uuid.UUID, int] = field(default_factory=dict)


def is_searchable(query: str) -> bool:
    return len(" ".join(query.split())) >= MIN_QUERY_LENGTH


async def _all(session: AsyncSession, model) -> list:
    return list((await session.execute(select(model))).scalars().all())


def _newest_first(document: Document) -> datetime:
    return document.created_at or datetime.min.replace(tzinfo=UTC)


async def search_words(session: AsyncSession, query: str) -> WordResults:
    """Every word match for `query` across all projects. Returns nothing for
    a query shorter than MIN_QUERY_LENGTH (after trimming)."""
    results = WordResults()
    if not is_searchable(query):
        return results

    projects = {project.id: project for project in await _all(session, Project)}

    for project in projects.values():
        match = match_text(project.title, query)
        if match:
            results.hits.append(
                WordHit("project", project.id, match.snippet, match.highlights, match.match_count)
            )

    papers_by_project: dict[uuid.UUID, list[WordHit]] = {}
    first_project = {
        document_id: ids[0] for document_id, ids in (await project_ids_by_document(session)).items()
    }
    for document in sorted(await _all(session, Document), key=_newest_first, reverse=True):
        project_id = first_project.get(document.id)
        if project_id not in projects:
            continue
        match = match_text(document.title, query)
        if match:
            papers_by_project.setdefault(project_id, []).append(
                WordHit(
                    "paper",
                    project_id,
                    match.snippet,
                    match.highlights,
                    match.match_count,
                    document_id=document.id,
                    title=document.title,
                )
            )
    for project_id, hits in papers_by_project.items():
        results.hits.extend(hits[:PAPERS_PER_PROJECT])
        if len(hits) > PAPERS_PER_PROJECT:
            results.more_papers[project_id] = len(hits) - PAPERS_PER_PROJECT

    for note in await _all(session, Note):
        if note.project_id not in projects or not (note.content or "").strip():
            continue
        match = match_text(note.content, query)
        if match:
            results.hits.append(
                WordHit("note", note.project_id, match.snippet, match.highlights, match.match_count)
            )

    for article in await _all(session, Article):
        if article.project_id not in projects:
            continue
        # One result per draft, matched on its title and its text together.
        title = (article.title or "").strip()
        combined = f"{title} — {article.content or ''}" if title else (article.content or "")
        if not combined.strip():
            continue
        match = match_text(combined, query, html_input=True)
        if match:
            results.hits.append(
                WordHit(
                    "draft",
                    article.project_id,
                    match.snippet,
                    match.highlights,
                    match.match_count,
                    title=title or None,
                )
            )

    return results
