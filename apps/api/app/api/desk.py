from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_session
from app.models.article import Article
from app.models.document import Document, IngestionStatus
from app.models.note import Note
from app.models.schemas import DeskDocument, DeskRead

router = APIRouter()


@router.get("/desk", response_model=DeskRead)
async def get_desk(session: AsyncSession = Depends(get_session)):
    """Single round-trip for the home desk: counts plus each paper's note/article flags."""
    documents = (await session.execute(select(Document))).scalars().all()
    notes = (await session.execute(select(Note))).scalars().all()
    articles = (await session.execute(select(Article))).scalars().all()

    notes_by_document = {note.document_id: note for note in notes}
    articles_by_document = {article.document_id for article in articles}
    now = datetime.now(timezone.utc)

    desk_documents: list[DeskDocument] = []
    notes_started = 0
    ready = 0

    for document in documents:
        if document.ingestion_status == IngestionStatus.READY:
            ready += 1
        note = notes_by_document.get(document.id)
        has_notes = bool(note and note.content.strip())
        if has_notes:
            notes_started += 1
        desk_documents.append(
            DeskDocument(
                id=document.id,
                title=document.title,
                ingestion_status=document.ingestion_status,
                last_opened_at=document.last_opened_at,
                created_at=document.created_at or now,
                has_notes=has_notes,
                has_article=document.id in articles_by_document,
            )
        )

    return DeskRead(
        papers=len(documents),
        ready=ready,
        notes_started=notes_started,
        articles_drafted=len(articles_by_document),
        documents=desk_documents,
    )
