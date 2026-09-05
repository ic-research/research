import json
import uuid
from collections.abc import AsyncIterator

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.explainer.graph import run_explainer
from app.api.documents import get_document_or_404
from app.db.session import get_session
from app.models.chat_turn import ChatTurn, ChatTurnStatus
from app.models.document import IngestionStatus
from app.models.schemas import ChatRequest, ChatTurnRead, NotReadyError

router = APIRouter()


def _sse_event(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


@router.post("/{document_id}/chat")
async def submit_chat(
    document_id: uuid.UUID,
    body: ChatRequest,
    session: AsyncSession = Depends(get_session),
):
    document = await get_document_or_404(session, document_id)
    if document.ingestion_status != IngestionStatus.READY:
        return JSONResponse(
            status_code=409,
            content=NotReadyError(ingestion_status=document.ingestion_status).model_dump(
                mode="json"
            ),
        )

    chat_turn = ChatTurn(
        document_id=document_id,
        selected_text=body.selected_text,
        question=body.question,
        status=ChatTurnStatus.PENDING,
    )
    session.add(chat_turn)
    await session.commit()
    await session.refresh(chat_turn)

    async def event_stream() -> AsyncIterator[str]:
        # NOTE: no intermediate `token` events yet — with_structured_output's
        # final-JSON-only response doesn't stream incrementally. contracts/api.md
        # allows "zero or more token frames" before the terminal event, so this
        # is a valid (if not yet fully streamed) implementation of the contract.
        result = await run_explainer(document_id, body.question, body.selected_text)

        if result["status"] == "complete":
            chat_turn.answer = result["answer"]
            chat_turn.status = ChatTurnStatus.COMPLETE
            chat_turn.cited_chunk_ids = [uuid.UUID(cid) for cid in result["cited_chunk_ids"]]
            await session.commit()
            yield _sse_event(
                "complete",
                {
                    "chat_turn_id": str(chat_turn.id),
                    "answer": chat_turn.answer,
                    "cited_chunk_ids": result["cited_chunk_ids"],
                },
            )
        else:
            chat_turn.status = ChatTurnStatus.FAILED
            chat_turn.error_message = result.get("error") or "The explainer failed to respond."
            await session.commit()
            yield _sse_event(
                "error",
                {"chat_turn_id": str(chat_turn.id), "message": chat_turn.error_message},
            )

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@router.get("/{document_id}/chat", response_model=list[ChatTurnRead])
async def get_chat_history(document_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    await get_document_or_404(session, document_id)
    result = await session.execute(
        select(ChatTurn).where(ChatTurn.document_id == document_id).order_by(ChatTurn.created_at.asc())
    )
    turns = result.scalars().all()
    return [
        ChatTurnRead(
            id=t.id,
            question=t.question,
            selected_text=t.selected_text,
            answer=t.answer,
            status=t.status,
            cited_chunk_ids=t.cited_chunk_ids,
            created_at=t.created_at,
        )
        for t in turns
    ]
