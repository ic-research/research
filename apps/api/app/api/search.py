"""GET /api/search: word and meaning search across every project
(specs/010-cross-project-search)."""

from __future__ import annotations

import asyncio
from dataclasses import replace

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_session
from app.models.project import Project
from app.models.schemas import MeaningErrorRead, MeaningStatusRead, SearchRead
from app.providers.runtime import refresh_provider_runtime
from app.search.meaning import MeaningUnavailable, PassageHit, search_meaning
from app.search.pages import page_of
from app.search.results import group_results
from app.search.words import is_searchable, search_words

router = APIRouter()

MAX_QUERY_LENGTH = 300


def _with_pages(hits: list[PassageHit]) -> list[PassageHit]:
    return [replace(h, page=page_of(h.document_id, h.source_filename, h.text)) for h in hits]


@router.get("/search", response_model=SearchRead)
async def search(q: str = "", meaning: bool = False, session: AsyncSession = Depends(get_session)):
    """Word matches always; passages close in meaning only with
    `meaning=true` (each one is a paid embedding call, so the search box
    asks on Enter, not per keystroke). A meaning failure never fails the
    request: word results come back with `meaning.error` (FR-009)."""
    query = " ".join(q.split())[:MAX_QUERY_LENGTH]
    words = await search_words(session, query)

    passages: list[PassageHit] = []
    status = MeaningStatusRead()
    if meaning and is_searchable(query):
        # Settings overrides (key, model) are per request, as in chat.
        await refresh_provider_runtime(session)
        try:
            passages = await asyncio.to_thread(_with_pages, await search_meaning(session, query))
            status = MeaningStatusRead(ran=True)
        except MeaningUnavailable as exc:
            status = MeaningStatusRead(error=MeaningErrorRead(code=exc.code, message=exc.message))

    projects = (await session.execute(select(Project))).scalars().all()
    groups = group_results({p.id: p.title for p in projects}, words, passages)
    return SearchRead(query=query, groups=groups, meaning=status)
