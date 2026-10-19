import base64
import binascii
import json
import uuid
from collections.abc import AsyncIterator
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.explainer.graph import IMAGE_ONLY_QUESTION, run_explainer
from app.api.lookups import get_project_or_404, ready_documents_for_project, rows_for
from app.config import get_settings
from app.db.session import get_session
from app.models.chat_turn import ChatTurn, ChatTurnStatus
from app.models.schemas import ChatImagePayload, ChatRequest, ChatTurnRead, NotReadyError
from app.providers.runtime import refresh_provider_runtime
from app.search.indexes import active_index, target

router = APIRouter()

CHAT_IMAGES_DIR = Path("data/chat_images")
_ALLOWED_IMAGE_TYPES = {"image/png", "image/jpeg", "image/webp", "image/gif"}
_IMAGE_EXTENSIONS = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
}
_IMAGE_ERRORS = {
    "unsupported_image_type": "Use a PNG, JPEG, WebP, or GIF image.",
    "invalid_image": "That image could not be read.",
    "image_too_large": "Images must be 4MB or smaller.",
    "too_many_images": "You can attach up to 8 images.",
}


def _sse_event(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


def _image_url(project_id: uuid.UUID, turn_id: uuid.UUID, index: int) -> str:
    return f"/api/projects/{project_id}/chat/{turn_id}/image/{index}"


def _decode_chat_image(image_base64: str, media_type: str | None) -> tuple[bytes, str]:
    resolved_type = media_type or "image/png"
    if resolved_type == "image/jpg":
        resolved_type = "image/jpeg"
    if resolved_type not in _ALLOWED_IMAGE_TYPES:
        raise ValueError("unsupported_image_type")
    try:
        raw = base64.b64decode(image_base64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("invalid_image") from exc
    if not raw:
        raise ValueError("invalid_image")
    if len(raw) > get_settings().max_chat_image_bytes:
        raise ValueError("image_too_large")
    return raw, resolved_type


def _save_chat_image(turn_id: uuid.UUID, index: int, raw: bytes, media_type: str) -> str:
    CHAT_IMAGES_DIR.mkdir(parents=True, exist_ok=True)
    path = CHAT_IMAGES_DIR / f"{turn_id}_{index}{_IMAGE_EXTENSIONS[media_type]}"
    path.write_bytes(raw)
    return str(path)


def _turn_images(turn: ChatTurn | None) -> list[dict]:
    if turn is None:
        return []
    return list(turn.images or [])


def _to_chat_turn_read(turn: ChatTurn) -> ChatTurnRead:
    return ChatTurnRead(
        id=turn.id,
        question=turn.question,
        selected_text=turn.selected_text,
        answer=turn.answer,
        status=turn.status,
        cited_chunk_ids=turn.cited_chunk_ids,
        created_at=turn.created_at,
        image_urls=[
            _image_url(turn.project_id, turn.id, index)
            for index, _ in enumerate(_turn_images(turn))
        ],
    )


def _decode_payloads(payloads: list[ChatImagePayload]) -> list[tuple[bytes, str]]:
    settings = get_settings()
    if len(payloads) > settings.max_chat_images:
        raise ValueError("too_many_images")
    return [
        _decode_chat_image(item.image_base64, item.image_media_type) for item in payloads
    ]


@router.post("/projects/{project_id}/chat")
async def submit_chat(
    project_id: uuid.UUID,
    body: ChatRequest,
    session: AsyncSession = Depends(get_session),
):
    await get_project_or_404(session, project_id)
    await refresh_provider_runtime(session)
    ready = await ready_documents_for_project(session, project_id)
    if not ready:
        return JSONResponse(
            status_code=409,
            content=NotReadyError(ingestion_status=None).model_dump(mode="json"),
        )

    # Chat searches the active embedding index (specs/013-bedrock-models).
    index = target(await active_index(session))
    ready_ids = {document.id for document in ready}
    focused_id = body.focused_document_id
    if focused_id is not None and focused_id not in ready_ids:
        focused_id = None

    question = (body.question or "").strip()
    payloads = body.collected_images()
    if not question and not payloads:
        return JSONResponse(
            status_code=422,
            content={
                "error": "empty_message",
                "message": "Type a question or attach an image.",
            },
        )

    try:
        decoded = _decode_payloads(payloads)
    except ValueError as exc:
        return JSONResponse(
            status_code=422,
            content={
                "error": str(exc),
                "message": _IMAGE_ERRORS.get(str(exc), "That image could not be used."),
            },
        )

    chat_turn = ChatTurn(
        project_id=project_id,
        focused_document_id=focused_id,
        selected_text=body.selected_text,
        question=question,
        status=ChatTurnStatus.PENDING,
        images=[],
    )
    session.add(chat_turn)
    await session.commit()
    await session.refresh(chat_turn)

    if decoded:
        chat_turn.images = [
            {
                "path": _save_chat_image(chat_turn.id, index, raw, media_type),
                "media_type": media_type,
            }
            for index, (raw, media_type) in enumerate(decoded)
        ]
        await session.commit()

    explainer_question = question or IMAGE_ONLY_QUESTION
    document_ids = [document.id for document in ready]

    async def event_stream() -> AsyncIterator[str]:
        result = await run_explainer(
            document_ids,
            explainer_question,
            body.selected_text,
            focused_document_id=focused_id,
            images=decoded,
            index=index,
        )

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


@router.get("/projects/{project_id}/chat/{turn_id}/image/{index}")
@router.get("/projects/{project_id}/chat/{turn_id}/image")
async def get_chat_image(
    project_id: uuid.UUID,
    turn_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    index: int = 0,
):
    await get_project_or_404(session, project_id)
    turn = await session.get(ChatTurn, turn_id)
    stored = _turn_images(turn)
    if turn is None or turn.project_id != project_id or index < 0 or index >= len(stored):
        raise HTTPException(status_code=404, detail="Chat image not found")

    record = stored[index]
    path = Path(record.get("path", ""))
    if not path.exists():
        raise HTTPException(status_code=404, detail="Chat image not found")

    return FileResponse(path, media_type=record.get("media_type") or "image/png")


@router.get("/projects/{project_id}/chat", response_model=list[ChatTurnRead])
async def get_chat_history(project_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    await get_project_or_404(session, project_id)
    turns = await rows_for(session, ChatTurn, "project_id", project_id)
    turns.sort(key=lambda item: item.created_at or datetime.min.replace(tzinfo=timezone.utc))
    return [_to_chat_turn_read(turn) for turn in turns]
