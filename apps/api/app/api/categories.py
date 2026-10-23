"""Library categories and subcategories (specs/014-paper-library, User Story 3,
FR-007 to FR-009, plan.md decision 8).

Two levels at most: a subcategory's parent must be top-level. Names are
unique among siblings, ignoring case; a clash is answered as 422, also when
it slips past the check and the database's unique index refuses it.
Deleting a category takes its subcategories, never its papers.
"""

import uuid

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.library import category_counts, category_tree
from app.api.lookups import get_document_or_404, rows_for
from app.db.session import get_session
from app.models.category import Category, PaperCategory
from app.models.document import Document
from app.models.schemas import (
    CategoryCreate,
    CategoryPapersAdd,
    CategoryRename,
    LibraryCategoryRead,
    PaperCategoriesPut,
    PaperCategoriesRead,
)

router = APIRouter()

MAX_NAME = 100


def _invalid(error: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=422, content={"error": error, "message": message})


def _clean_name(raw: str) -> str | JSONResponse:
    name = " ".join(raw.split())
    if not name:
        return _invalid("invalid_name", "Give the category a name.")
    if len(name) > MAX_NAME:
        return _invalid("invalid_name", f"Keep the name under {MAX_NAME} characters.")
    return name


async def _all_categories(session: AsyncSession) -> list[Category]:
    return list((await session.execute(select(Category))).scalars().all())


async def _get_category_or_404(session: AsyncSession, category_id: uuid.UUID) -> Category:
    category = await session.get(Category, category_id)
    if category is None:
        raise HTTPException(status_code=404, detail="Category not found")
    return category


def _name_taken(name: str, parent_name: str | None) -> JSONResponse:
    if parent_name is None:
        message = f"There's already a category called “{name}”."
    else:
        message = f"“{parent_name}” already has a subcategory called “{name}”."
    return _invalid("name_taken", message)


def _sibling_named(
    categories: list[Category], name: str, parent_id: uuid.UUID | None, besides: uuid.UUID | None
) -> bool:
    # lower(), as the database's unique indexes compare.
    return any(
        c.parent_id == parent_id and c.name.lower() == name.lower() and c.id != besides
        for c in categories
    )


async def _read(session: AsyncSession, category: Category) -> LibraryCategoryRead:
    categories = await _all_categories(session)
    links = list((await session.execute(select(PaperCategory))).scalars().all())
    return LibraryCategoryRead(
        id=category.id,
        name=category.name,
        parent_id=category.parent_id,
        paper_count=category_counts(categories, links).get(category.id, 0),
    )


async def _commit_name(
    session: AsyncSession, name: str, parent_name: str | None
) -> JSONResponse | None:
    """Commits, answering a clash the unique index caught (two requests at
    once) as the check would have. The names are passed in: the rollback
    expires every loaded row, and reading one again here can't load it."""
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        return _name_taken(name, parent_name)
    return None


@router.post("/categories", status_code=201, response_model=LibraryCategoryRead)
async def create_category(body: CategoryCreate, session: AsyncSession = Depends(get_session)):
    name = _clean_name(body.name)
    if isinstance(name, JSONResponse):
        return name
    parent_name = None
    if body.parent_id is not None:
        parent = await session.get(Category, body.parent_id)
        if parent is None:
            return _invalid("invalid_parent", "That category no longer exists.")
        if parent.parent_id is not None:
            return _invalid("invalid_parent", "A subcategory can't hold subcategories.")
        parent_name = parent.name
    if _sibling_named(await _all_categories(session), name, body.parent_id, None):
        return _name_taken(name, parent_name)

    category = Category(id=uuid.uuid4(), name=name, parent_id=body.parent_id)
    session.add(category)
    if (clash := await _commit_name(session, name, parent_name)) is not None:
        return clash
    await session.refresh(category)
    return LibraryCategoryRead(
        id=category.id, name=category.name, parent_id=category.parent_id, paper_count=0
    )


@router.patch("/categories/{category_id}", response_model=LibraryCategoryRead)
async def rename_category(
    category_id: uuid.UUID, body: CategoryRename, session: AsyncSession = Depends(get_session)
):
    category = await _get_category_or_404(session, category_id)
    name = _clean_name(body.name)
    if isinstance(name, JSONResponse):
        return name
    parent = await session.get(Category, category.parent_id) if category.parent_id else None
    parent_name = parent.name if parent else None
    if _sibling_named(await _all_categories(session), name, category.parent_id, category.id):
        return _name_taken(name, parent_name)

    category.name = name
    if (clash := await _commit_name(session, name, parent_name)) is not None:
        return clash
    return await _read(session, category)


@router.delete("/categories/{category_id}", status_code=204)
async def delete_category(category_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    """Its subcategories go too (the client confirms that first, FR-009);
    papers stay in the library and in their other categories."""
    category = await _get_category_or_404(session, category_id)
    doomed = [category, *await rows_for(session, Category, "parent_id", category.id)]
    # The database cascades these; listed so every session sees them go.
    for each in doomed:
        for link in await rows_for(session, PaperCategory, "category_id", each.id):
            await session.delete(link)
    for each in reversed(doomed):
        await session.delete(each)
    await session.commit()
    return Response(status_code=204)


@router.put("/documents/{document_id}/categories", response_model=PaperCategoriesRead)
async def set_paper_categories(
    document_id: uuid.UUID, body: PaperCategoriesPut, session: AsyncSession = Depends(get_session)
):
    """Sets a paper's categories, all of them: from its row or its detail
    screen (User Story 3, scenario 2)."""
    await get_document_or_404(session, document_id)
    known = {c.id: c for c in await _all_categories(session)}
    wanted = set(body.category_ids)
    if wanted - known.keys():
        return _invalid("unknown_category", "One of those categories no longer exists.")

    current = await rows_for(session, PaperCategory, "document_id", document_id)
    for link in current:
        if link.category_id not in wanted:
            await session.delete(link)
    filed = {link.category_id for link in current}
    for category_id in wanted - filed:
        session.add(PaperCategory(document_id=document_id, category_id=category_id))
    await session.commit()
    return PaperCategoriesRead(
        category_ids=[c.id for c in category_tree(list(known.values())) if c.id in wanted]
    )


@router.post("/categories/{category_id}/papers", response_model=LibraryCategoryRead)
async def add_papers_to_category(
    category_id: uuid.UUID, body: CategoryPapersAdd, session: AsyncSession = Depends(get_session)
):
    """Papers dropped onto a category (User Story 3, scenario 7). Papers
    already in it stay as they are; nothing is added if one is unknown."""
    category = await _get_category_or_404(session, category_id)
    for document_id in set(body.document_ids):
        if await session.get(Document, document_id) is None:
            return _invalid("unknown_paper", "One of those papers is no longer in your library.")
    filed = {
        link.document_id
        for link in await rows_for(session, PaperCategory, "category_id", category.id)
    }
    for document_id in set(body.document_ids) - filed:
        session.add(PaperCategory(document_id=document_id, category_id=category.id))
    await session.commit()
    return await _read(session, category)
