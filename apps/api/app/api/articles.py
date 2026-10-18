import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from fastapi.responses import JSONResponse, Response
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.agents.article_evaluator.graph import run_article_evaluator
from app.agents.article_writer.graph import run_article_writer
from app.agents.note_extender.graph import run_note_extender
from app.api.lookups import (
    documents_for_project,
    excerpts_for_project,
    first_for,
    get_project_or_404,
)
from app.api.notes import get_or_create_note
from app.articles.citation_style import CitationDisplay, CitationStyle, Paper, citation_display
from app.articles.citations import attach_citations, sync_references, uncited_claims
from app.articles.details_lookup import (
    due_for_retry,
    fill_missing_details,
    lookup_running,
    mark_tried,
    retry_in_background,
)
from app.articles.markdown import (
    content_to_sections,
    html_to_plain_text,
    insert_after_passage,
    looks_like_html,
    sections_to_html,
)
from app.db.session import get_session, get_session_factory
from app.models.article import Article
from app.models.article_proposal import ArticleProposal
from app.models.evaluation_report import EvaluationReport
from app.models.schemas import (
    ArticlePatch,
    ArticleRead,
    EmptySelectionError,
    EvaluationRead,
    ExtendFailedError,
    ExtendRequest,
    GenerationFailedError,
    NoNotesError,
    NoteProposalRead,
)
from app.providers.runtime import refresh_provider_runtime

router = APIRouter()


async def _get_note_content(session: AsyncSession, project_id: uuid.UUID) -> str:
    note = await get_or_create_note(session, project_id)
    return note.content


async def _get_article_or_404(session: AsyncSession, article_id: uuid.UUID) -> Article:
    article = await session.get(Article, article_id)
    if article is None:
        raise HTTPException(status_code=404, detail="Article not found")
    return article


async def get_or_create_article(session: AsyncSession, project_id: uuid.UUID) -> Article:
    article = await first_for(session, Article, "project_id", project_id)
    if article is None:
        article = Article(project_id=project_id, title="", content="")
        session.add(article)
        await session.commit()
        await session.refresh(article)
    return article


async def _citations(
    session: AsyncSession, article: Article
) -> tuple[CitationStyle, CitationDisplay]:
    """The article's style and how its citations read in it, for the
    article response and the exports alike (specs/011, T006)."""
    style = article.citation_style or "numbered"
    papers = [
        Paper(
            id=str(document.id),
            title=document.title,
            authors=document.authors,
            year=document.year,
            arxiv_id=document.arxiv_id,
            doi=document.doi,
        )
        for document in await documents_for_project(session, article.project_id)
    ]
    return style, citation_display(style, article.references or [], papers)


async def _to_article_read(session: AsyncSession, article: Article) -> ArticleRead:
    report = await session.get(EvaluationReport, article.id)
    evaluation = None
    if report is not None:
        evaluation = EvaluationRead(
            coverage_gaps=report.coverage_gaps,
            unsupported_claims=report.unsupported_claims,
            # Reports written before this field existed (or not yet flushed)
            # have no value here yet.
            uncited_claims=report.uncited_claims or [],
            overall_assessment=report.overall_assessment,
            stale=report.evaluated_article_version != article.updated_at,
        )
    proposal = await session.get(ArticleProposal, article.id)
    style, display = await _citations(session, article)
    return ArticleRead(
        id=article.id,
        title=article.title,
        content=article.content,
        updated_at=article.updated_at,
        # A freshly constructed (not-yet-flushed) Article has no value here
        # yet — the column default only applies at INSERT — so coalesce.
        references=article.references or [],
        citation_style=style,
        citation_display=display,
        evaluation=evaluation,
        pending_proposal=(
            NoteProposalRead(selected_passage=proposal.selected_passage, suggestion=proposal.suggestion)
            if proposal
            else None
        ),
    )


@router.get("/projects/{project_id}/article", response_model=ArticleRead)
async def get_article(
    project_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session),
    session_factory=Depends(get_session_factory),
):
    await get_project_or_404(session, project_id)
    article = await get_or_create_article(session, project_id)
    read = await _to_article_read(session, article)
    if read.citation_style != "author_year":
        return read
    # Papers whose authors couldn't be looked up earlier (arXiv throttling
    # at import, say) are tried again, after this response (FR-007).
    due = due_for_retry(await documents_for_project(session, project_id))
    if due:
        mark_tried(due)
        background_tasks.add_task(
            retry_in_background, project_id, [str(d.id) for d in due], session_factory
        )
    if due or lookup_running(project_id):
        read.citation_display.lookup_pending = True
    return read


@router.patch("/articles/{article_id}", response_model=ArticleRead)
async def patch_article(
    article_id: uuid.UUID,
    body: ArticlePatch,
    session: AsyncSession = Depends(get_session),
):
    article = await _get_article_or_404(session, article_id)
    changed = False
    if body.title is not None and body.title != article.title:
        article.title = body.title
        changed = True
    if body.content is not None and body.content != article.content:
        article.content = body.content
        # The editor's markers decide the references: a manual insert adds
        # one, deleting a marker removes it (FR-009).
        article.references = sync_references(body.content, article.references or [])
        changed = True
    if body.citation_style is not None and body.citation_style != article.citation_style:
        article.citation_style = body.citation_style
        if not changed and "updated_at" in sa_inspect(article).dict:
            # The style is presentation, not an edit: keep updated_at (which
            # the evaluation's staleness is measured against) instead of
            # letting the column's onupdate bump it. Before any query, which
            # would autoflush the change with updated_at=now() first.
            flag_modified(article, "updated_at")
        if body.citation_style == "author_year":
            # Older imports get their authors and year once (spec 011, FR-007).
            await fill_missing_details(await documents_for_project(session, article.project_id))
    # An autosave that changes nothing must not mark the evaluation stale.
    if changed:
        article.updated_at = datetime.now(timezone.utc)
    await session.commit()
    await session.refresh(article)
    return await _to_article_read(session, article)


@router.post("/projects/{project_id}/article", status_code=201, response_model=ArticleRead)
async def generate_article(project_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    await get_project_or_404(session, project_id)
    notes_content = await _get_note_content(session, project_id)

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

    article = await first_for(session, Article, "project_id", project_id)
    # Real HTML from the start, not markdown-ish text the client
    # upconverts on first load — attach_citations needs an actual <sup>
    # tag to survive, which markdown-ish content would HTML-escape.
    content = sections_to_html(result["sections"])

    excerpts = await excerpts_for_project(session, project_id)
    content, references = attach_citations(
        content,
        [
            {
                "id": str(excerpt.id),
                "document_id": str(excerpt.document_id),
                "page": excerpt.page,
                "quoted_text": excerpt.quoted_text,
            }
            for excerpt in excerpts
        ],
    )

    if article is not None:
        article.title = result["title"]
        article.content = content
        article.references = references
        article.updated_at = datetime.now(timezone.utc)
    else:
        article = Article(project_id=project_id, title=result["title"], content=content, references=references)
        session.add(article)
    proposal = await session.get(ArticleProposal, article.id) if article.id else None
    if proposal is not None:
        await session.delete(proposal)
    await session.commit()
    await session.refresh(article)

    return await _to_article_read(session, article)


@router.post("/articles/{article_id}/evaluate", response_model=EvaluationRead)
async def evaluate_article(article_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    article = await _get_article_or_404(session, article_id)
    notes_content = await _get_note_content(session, article.project_id)

    sections = content_to_sections(article.content)
    await refresh_provider_runtime(session)
    result = await run_article_evaluator(notes_content, article.title, sections)
    if result["status"] != "complete":
        return JSONResponse(
            status_code=502,
            content=GenerationFailedError(
                error="evaluation_failed", message=result.get("error") or "Evaluation failed."
            ).model_dump(),
        )

    uncited = uncited_claims(article.content, result.get("factual_claims") or [])

    report = await session.get(EvaluationReport, article.id)
    if report is not None:
        report.coverage_gaps = result["coverage_gaps"]
        report.unsupported_claims = result["unsupported_claims"]
        report.uncited_claims = uncited
        report.overall_assessment = result["overall_assessment"]
        report.evaluated_article_version = article.updated_at
    else:
        report = EvaluationReport(
            article_id=article.id,
            coverage_gaps=result["coverage_gaps"],
            unsupported_claims=result["unsupported_claims"],
            uncited_claims=uncited,
            overall_assessment=result["overall_assessment"],
            evaluated_article_version=article.updated_at,
        )
        session.add(report)
    await session.commit()

    return EvaluationRead(
        coverage_gaps=report.coverage_gaps,
        unsupported_claims=report.unsupported_claims,
        uncited_claims=report.uncited_claims,
        overall_assessment=report.overall_assessment,
        stale=False,
    )


@router.post("/articles/{article_id}/extend", status_code=201, response_model=NoteProposalRead)
async def extend_article(
    article_id: uuid.UUID,
    body: ExtendRequest,
    session: AsyncSession = Depends(get_session),
):
    article = await _get_article_or_404(session, article_id)

    if not body.selected_passage.strip():
        return JSONResponse(status_code=422, content=EmptySelectionError().model_dump())

    await refresh_provider_runtime(session)
    surrounding = html_to_plain_text(article.content) if looks_like_html(article.content) else article.content
    result = await run_note_extender(
        note_id=article.id,
        selected_passage=html_to_plain_text(body.selected_passage)
        if looks_like_html(body.selected_passage)
        else body.selected_passage,
        surrounding_context=surrounding,
    )

    if result["status"] != "complete":
        return JSONResponse(
            status_code=502,
            content=ExtendFailedError(
                message=result.get("error") or "The extender failed to respond."
            ).model_dump(),
        )

    existing = await session.get(ArticleProposal, article.id)
    if existing is not None:
        existing.selected_passage = body.selected_passage
        existing.selection_start = body.selection_start
        existing.selection_end = body.selection_end
        existing.suggestion = result["suggestion"]
    else:
        session.add(
            ArticleProposal(
                article_id=article.id,
                selected_passage=body.selected_passage,
                selection_start=body.selection_start,
                selection_end=body.selection_end,
                suggestion=result["suggestion"],
            )
        )
    await session.commit()
    return NoteProposalRead(selected_passage=body.selected_passage, suggestion=result["suggestion"])


@router.post("/articles/{article_id}/proposal/accept", response_model=ArticleRead)
async def accept_article_proposal(article_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    article = await _get_article_or_404(session, article_id)
    proposal = await session.get(ArticleProposal, article_id)
    if proposal is None:
        raise HTTPException(status_code=404, detail="No pending proposal")

    inserted = insert_after_passage(article.content, proposal.selected_passage, proposal.suggestion)
    if inserted is None:
        await session.delete(proposal)
        await session.commit()
        raise HTTPException(
            status_code=409,
            detail="The article changed since this suggestion was made. Please reselect and try again.",
        )

    article.content = inserted
    article.updated_at = datetime.now(timezone.utc)
    await session.delete(proposal)
    await session.commit()
    await session.refresh(article)
    return await _to_article_read(session, article)


@router.post("/articles/{article_id}/proposal/discard", status_code=204)
async def discard_article_proposal(article_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    proposal = await session.get(ArticleProposal, article_id)
    if proposal is not None:
        await session.delete(proposal)
        await session.commit()
    return Response(status_code=204)


@router.get("/articles/{article_id}/export")
async def export_article(
    article_id: uuid.UUID,
    format: str = "md",
    session: AsyncSession = Depends(get_session),
):
    """Export the article as a downloadable file.

    Query params:
        format: "md" (Markdown) or "docx" (Word). PDF is handled
                client-side via window.print().
    """
    from app.articles.export import html_to_docx, html_to_markdown

    article = await _get_article_or_404(session, article_id)
    # Citations read as they do in the editor, and a References section
    # follows when there are any (specs/011-author-year-citations, FR-010).
    style, display = await _citations(session, article)

    if format == "docx":
        content_bytes = html_to_docx(
            article.content, title=article.title, style=style, display=display
        )
        filename = _safe_filename(article.title or "article") + ".docx"
        return Response(
            content=content_bytes,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    # Default to markdown
    md_text = html_to_markdown(article.content, title=article.title, style=style, display=display)
    filename = _safe_filename(article.title or "article") + ".md"
    return Response(
        content=md_text.encode("utf-8"),
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _safe_filename(title: str) -> str:
    """Sanitize a title into a safe filename."""
    import re

    name = re.sub(r'[<>:"/\\|?*]', "", title).strip()
    name = re.sub(r"\s+", "_", name)
    return name[:80] or "article"

