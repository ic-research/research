import uuid

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.note_extender.graph import run_note_extender
from app.api.documents import get_document_or_404
from app.db.session import get_session
from app.models.note import Note
from app.models.note_proposal import NoteProposal
from app.models.schemas import (
    EmptySelectionError,
    ExtendFailedError,
    ExtendRequest,
    NotePatch,
    NoteProposalRead,
    NoteRead,
)
from app.providers.runtime import refresh_provider_runtime

router = APIRouter()


async def _get_or_create_note(session: AsyncSession, document_id: uuid.UUID) -> Note:
    """Notes are created lazily on first access — there's no explicit
    "create a note" step (research.md §1)."""
    result = await session.execute(select(Note).where(Note.document_id == document_id))
    note = result.scalars().first()
    if note is None:
        note = Note(document_id=document_id, content="")
        session.add(note)
        await session.commit()
        await session.refresh(note)
    return note


async def _get_note_or_404(session: AsyncSession, note_id: uuid.UUID) -> Note:
    note = await session.get(Note, note_id)
    if note is None:
        raise HTTPException(status_code=404, detail="Note not found")
    return note


def _to_note_read(note: Note, proposal: NoteProposal | None) -> NoteRead:
    return NoteRead(
        note_id=note.id,
        content=note.content,
        updated_at=note.updated_at,
        pending_proposal=(
            NoteProposalRead(selected_passage=proposal.selected_passage, suggestion=proposal.suggestion)
            if proposal
            else None
        ),
    )


@router.get("/documents/{document_id}/note", response_model=NoteRead)
async def get_note(document_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    await get_document_or_404(session, document_id)
    note = await _get_or_create_note(session, document_id)
    proposal = await session.get(NoteProposal, note.id)
    return _to_note_read(note, proposal)


@router.patch("/notes/{note_id}", response_model=NoteRead)
async def patch_note(note_id: uuid.UUID, body: NotePatch, session: AsyncSession = Depends(get_session)):
    note = await _get_note_or_404(session, note_id)
    note.content = body.content
    await session.commit()
    await session.refresh(note)
    return _to_note_read(note, None)


@router.post("/notes/{note_id}/extend", status_code=201, response_model=NoteProposalRead)
async def extend_note(note_id: uuid.UUID, body: ExtendRequest, session: AsyncSession = Depends(get_session)):
    note = await _get_note_or_404(session, note_id)

    if not body.selected_passage.strip():
        return JSONResponse(status_code=422, content=EmptySelectionError().model_dump())

    await refresh_provider_runtime(session)
    result = await run_note_extender(
        note_id=note.id,
        selected_passage=body.selected_passage,
        surrounding_context=note.content,
    )

    if result["status"] != "complete":
        return JSONResponse(
            status_code=502,
            content=ExtendFailedError(
                message=result.get("error") or "The extender failed to respond."
            ).model_dump(),
        )

    # Upsert: at most one pending proposal per note (research.md §2, FR-010)
    existing = await session.get(NoteProposal, note.id)
    if existing is not None:
        existing.selected_passage = body.selected_passage
        existing.selection_start = body.selection_start
        existing.selection_end = body.selection_end
        existing.suggestion = result["suggestion"]
    else:
        session.add(
            NoteProposal(
                note_id=note.id,
                selected_passage=body.selected_passage,
                selection_start=body.selection_start,
                selection_end=body.selection_end,
                suggestion=result["suggestion"],
            )
        )
    await session.commit()

    return NoteProposalRead(selected_passage=body.selected_passage, suggestion=result["suggestion"])


@router.post("/notes/{note_id}/proposal/accept", response_model=NoteRead)
async def accept_proposal(note_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    note = await _get_note_or_404(session, note_id)
    proposal = await session.get(NoteProposal, note_id)
    if proposal is None:
        raise HTTPException(status_code=404, detail="No pending proposal")

    stale = (
        proposal.selection_end > len(note.content)
        or note.content[proposal.selection_start : proposal.selection_end] != proposal.selected_passage
    )
    if stale:
        await session.delete(proposal)
        await session.commit()
        raise HTTPException(
            status_code=409,
            detail="The note changed since this suggestion was made. Please reselect and try again.",
        )

    note.content = (
        note.content[: proposal.selection_end] + proposal.suggestion + note.content[proposal.selection_end :]
    )
    await session.delete(proposal)
    await session.commit()
    await session.refresh(note)

    return _to_note_read(note, None)


@router.post("/notes/{note_id}/proposal/discard", status_code=204)
async def discard_proposal(note_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    proposal = await session.get(NoteProposal, note_id)
    if proposal is not None:
        await session.delete(proposal)
        await session.commit()
    return Response(status_code=204)
