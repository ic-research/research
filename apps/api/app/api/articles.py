import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agents.article_evaluator.graph import run_article_evaluator
from app.agents.article_writer.graph import run_article_writer, run_revise_section
from app.api.documents import get_document_or_404
from app.db.session import get_session
from app.models.article import Article
from app.models.evaluation_report import EvaluationReport
from app.models.note import Note
from app.models.schemas import (
    ArticleRead,
    EvaluationRead,
    GenerationFailedError,
    NoNotesError,
    ReviseSectionRequest,
    SectionNotFoundError,
)
from app.providers.runtime import refresh_provider_runtime

router = APIRouter()


async def _get_note_content(session: AsyncSession, document_id: uuid.UUID) -> str:
    result = await session.execute(select(Note).where(Note.document_id == document_id))
    note = result.scalars().first()
    return note.content if note else ""


async def _get_article_or_404(session: AsyncSession, article_id: uuid.UUID) -> Article:
    article = await session.get(Article, article_id)
    if article is None:
        raise HTTPException(status_code=404, detail="Article not found")
    return article


async def _to_article_read(session: AsyncSession, article: Article) -> ArticleRead:
    report = await session.get(EvaluationReport, article.id)
    evaluation = None
    if report is not None:
        evaluation = EvaluationRead(
            coverage_gaps=report.coverage_gaps,
            unsupported_claims=report.unsupported_claims,
            overall_assessment=report.overall_assessment,
            stale=report.evaluated_article_version != article.updated_at,
        )
    return ArticleRead(
        id=article.id,
        title=article.title,
        sections=article.sections,
        updated_at=article.updated_at,
        evaluation=evaluation,
    )


@router.post("/documents/{document_id}/article", status_code=201, response_model=ArticleRead)
async def generate_article(document_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    await get_document_or_404(session, document_id)
    notes_content = await _get_note_content(session, document_id)

    if not notes_content.strip():
        return JSONResponse(status_code=409, content=NoNotesError().model_dump())

    await refresh_provider_runtime(session)
    result = await run_article_writer(notes_content)
    if result["status"] != "complete":
        return JSONResponse(
            status_code=502,
            content=GenerationFailedError(
                error="generation_failed", message=result.get("error") or "Article generation failed."
            ).model_dump(),
        )

    query = await session.execute(select(Article).where(Article.document_id == document_id))
    article = query.scalars().first()
    if article is not None:
        article.title = result["title"]
        article.sections = result["sections"]
        # Set explicitly rather than relying on the column's onupdate=func.now()
        # default: that only fires against a real DB flush, and the staleness
        # comparison in _to_article_read needs this to be authoritative and
        # testable without one (constitution Principle VI).
        article.updated_at = datetime.now(timezone.utc)
    else:
        article = Article(document_id=document_id, title=result["title"], sections=result["sections"])
        session.add(article)
    await session.commit()
    await session.refresh(article)

    return await _to_article_read(session, article)


@router.get("/documents/{document_id}/article", response_model=ArticleRead)
async def get_article(document_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    await get_document_or_404(session, document_id)
    query = await session.execute(select(Article).where(Article.document_id == document_id))
    article = query.scalars().first()
    if article is None:
        raise HTTPException(status_code=404, detail="No article generated yet")
    return await _to_article_read(session, article)


@router.post("/articles/{article_id}/evaluate", response_model=EvaluationRead)
async def evaluate_article(article_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    article = await _get_article_or_404(session, article_id)
    notes_content = await _get_note_content(session, article.document_id)

    await refresh_provider_runtime(session)
    result = await run_article_evaluator(notes_content, article.title, article.sections)
    if result["status"] != "complete":
        return JSONResponse(
            status_code=502,
            content=GenerationFailedError(
                error="evaluation_failed", message=result.get("error") or "Evaluation failed."
            ).model_dump(),
        )

    report = await session.get(EvaluationReport, article.id)
    if report is not None:
        report.coverage_gaps = result["coverage_gaps"]
        report.unsupported_claims = result["unsupported_claims"]
        report.overall_assessment = result["overall_assessment"]
        report.evaluated_article_version = article.updated_at
    else:
        report = EvaluationReport(
            article_id=article.id,
            coverage_gaps=result["coverage_gaps"],
            unsupported_claims=result["unsupported_claims"],
            overall_assessment=result["overall_assessment"],
            evaluated_article_version=article.updated_at,
        )
        session.add(report)
    await session.commit()

    return EvaluationRead(
        coverage_gaps=report.coverage_gaps,
        unsupported_claims=report.unsupported_claims,
        overall_assessment=report.overall_assessment,
        stale=False,
    )


@router.post("/articles/{article_id}/sections/{index}/revise", response_model=ArticleRead)
async def revise_section(
    article_id: uuid.UUID,
    index: int,
    body: ReviseSectionRequest,
    session: AsyncSession = Depends(get_session),
):
    article = await _get_article_or_404(session, article_id)

    if index < 0 or index >= len(article.sections):
        return JSONResponse(
            status_code=404,
            content=SectionNotFoundError(
                message=f"This article has no section at index {index}."
            ).model_dump(),
        )

    notes_content = await _get_note_content(session, article.document_id)
    await refresh_provider_runtime(session)
    result = await run_revise_section(
        notes_content, article.title, article.sections, index, body.instruction
    )
    if result["status"] != "complete":
        return JSONResponse(
            status_code=502,
            content=GenerationFailedError(
                error="revision_failed", message=result.get("error") or "Section revision failed."
            ).model_dump(),
        )

    # Only the targeted index is overwritten — every other section is
    # untouched by construction (FR-013).
    sections = list(article.sections)
    sections[index] = result["section"]
    article.sections = sections
    article.updated_at = datetime.now(timezone.utc)  # see the generate handler's comment above
    await session.commit()
    await session.refresh(article)

    return await _to_article_read(session, article)
