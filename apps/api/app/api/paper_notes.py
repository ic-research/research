"""A paper's own notes (specs/014-paper-library, FR-013, plan.md decision 9):
one per paper, the same wherever it's opened, unlike a project's notes.

The client autosaves the whole text, debounced, as project notes do (spec
003); the last write wins. Nothing is stored until something is written.
The notes go with the paper (delete_document_tree).
"""

import uuid

from fastapi import APIRouter, Depends
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.lookups import get_document_or_404
from app.db.session import get_session
from app.models.paper_note import PaperNote
from app.models.schemas import PaperNotePut, PaperNoteRead

router = APIRouter()


@router.get("/documents/{document_id}/note", response_model=PaperNoteRead)
async def get_paper_note(document_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    await get_document_or_404(session, document_id)
    note = await session.get(PaperNote, document_id)
    if note is None:
        return PaperNoteRead(content="")
    return PaperNoteRead(content=note.content, updated_at=note.updated_at)


@router.put("/documents/{document_id}/note", response_model=PaperNoteRead)
async def put_paper_note(
    document_id: uuid.UUID, body: PaperNotePut, session: AsyncSession = Depends(get_session)
):
    await get_document_or_404(session, document_id)
    note = await session.get(PaperNote, document_id)
    if note is None:
        session.add(PaperNote(document_id=document_id, content=body.content))
        try:
            await session.commit()
        except IntegrityError:
            # Another save created it first (two tabs): this one still wins.
            await session.rollback()
            note = await session.get(PaperNote, document_id)
            note.content = body.content
            await session.commit()
    else:
        note.content = body.content
        await session.commit()
    note = await session.get(PaperNote, document_id)
    await session.refresh(note)
    return PaperNoteRead(content=note.content, updated_at=note.updated_at)
