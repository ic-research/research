"""The paper library, outside any project (specs/014-paper-library, User Story 1).

GET /library lists every paper as a light row with the category tree; the
browser filters, sorts and searches it (plan.md, decision 7). POST
/library/papers adds a paper by file or link without putting it in a
project.
"""

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, File, Form, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.documents import ingest_upload
from app.api.lookups import project_ids_by_document
from app.db.session import get_session
from app.models.category import Category, PaperCategory
from app.models.document import Document
from app.models.schemas import (
    DocumentSummary,
    LibraryCategoryRead,
    LibraryPaperRead,
    LibraryRead,
)

router = APIRouter()


def _newest_first(document: Document) -> datetime:
    return document.created_at or datetime.min.replace(tzinfo=UTC)


def category_tree(categories: list[Category]) -> list[Category]:
    """Top-level categories by name, each followed by its subcategories."""
    by_name = sorted(categories, key=lambda c: (c.name.casefold(), str(c.id)))
    ordered: list[Category] = []
    for parent in (c for c in by_name if c.parent_id is None):
        ordered.append(parent)
        ordered.extend(c for c in by_name if c.parent_id == parent.id)
    return ordered


def category_counts(categories: list[Category], links: list[PaperCategory]) -> dict:
    """Each category's papers, its subcategories' included, each paper once
    (FR-008)."""
    in_category: dict = {}
    for link in links:
        in_category.setdefault(link.category_id, set()).add(link.document_id)
    counts = {}
    for category in categories:
        papers = set(in_category.get(category.id, set()))
        for child in categories:
            if child.parent_id == category.id:
                papers |= in_category.get(child.id, set())
        counts[category.id] = len(papers)
    return counts


@router.get("/library", response_model=LibraryRead)
async def get_library(session: AsyncSession = Depends(get_session)):
    documents = (await session.execute(select(Document))).scalars().all()
    categories = (await session.execute(select(Category))).scalars().all()
    links = (await session.execute(select(PaperCategory))).scalars().all()
    projects = await project_ids_by_document(session)

    counts = category_counts(list(categories), list(links))
    by_document: dict = {}
    for link in links:
        by_document.setdefault(link.document_id, []).append(link.category_id)

    return LibraryRead(
        papers=[
            LibraryPaperRead(
                id=d.id,
                title=d.title,
                authors=d.authors,
                year=d.year,
                venue=d.venue,
                ingestion_status=d.ingestion_status,
                ingestion_error=d.ingestion_error,
                page_count=d.page_count,
                created_at=d.created_at or datetime.now(UTC),
                last_opened_at=d.last_opened_at,
                project_ids=projects.get(d.id, []),
                category_ids=by_document.get(d.id, []),
            )
            for d in sorted(documents, key=_newest_first, reverse=True)
        ],
        categories=[
            LibraryCategoryRead(
                id=c.id, name=c.name, parent_id=c.parent_id, paper_count=counts[c.id]
            )
            for c in category_tree(list(categories))
        ],
        unfiled=sum(1 for d in documents if d.id not in by_document),
    )


@router.post("/library/papers", status_code=201, response_model=DocumentSummary)
async def add_library_paper(
    file: UploadFile | None = File(default=None),
    url: str | None = Form(default=None),
    session: AsyncSession = Depends(get_session),
):
    """A paper straight into the library, in no project (FR-002)."""
    return await ingest_upload(session, None, file, url)
