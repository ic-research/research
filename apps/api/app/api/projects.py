import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.documents import ingest_upload, to_summary
from app.api.lookups import (
    add_to_project,
    documents_for_project,
    get_project_or_404,
    project_ids_by_document,
    remove_from_project,
    rows_for,
)
from app.db.session import get_session
from app.models.article import Article
from app.models.chat_turn import ChatTurn
from app.models.evaluation_report import EvaluationReport
from app.models.note import Note
from app.models.note_proposal import NoteProposal
from app.models.article_proposal import ArticleProposal
from app.models.document import Document
from app.models.project import Project
from app.models.project_paper import ProjectPaper
from app.models.schemas import (
    DocumentSummary,
    ProjectCreate,
    ProjectDetail,
    ProjectPapersAdd,
    ProjectRename,
    ProjectSummary,
)

router = APIRouter()

_DEFAULT_TITLE = "Untitled project"


def _clean_title(raw: str | None) -> str | JSONResponse:
    title = (raw or "").strip() or _DEFAULT_TITLE
    if len(title) > 200:
        return JSONResponse(
            status_code=422,
            content={"error": "invalid_title", "message": "Name must be 200 characters or fewer."},
        )
    return title


def to_project_summary(project: Project) -> ProjectSummary:
    return ProjectSummary(
        id=project.id,
        title=project.title,
        created_at=project.created_at,
        last_opened_at=project.last_opened_at,
    )


@router.post("", status_code=201, response_model=ProjectSummary)
async def create_project(body: ProjectCreate = ProjectCreate(), session: AsyncSession = Depends(get_session)):
    cleaned = _clean_title(body.title)
    if isinstance(cleaned, JSONResponse):
        return cleaned
    project = Project(title=cleaned)
    session.add(project)
    await session.commit()
    await session.refresh(project)
    return to_project_summary(project)


@router.get("", response_model=list[ProjectSummary])
async def list_projects(session: AsyncSession = Depends(get_session)):
    result = await session.execute(select(Project).order_by(Project.created_at.desc()))
    projects = result.scalars().all()
    return [to_project_summary(project) for project in projects]


@router.get("/{project_id}", response_model=ProjectDetail)
async def get_project(project_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    project = await get_project_or_404(session, project_id)
    project.last_opened_at = datetime.now(timezone.utc)
    await session.commit()
    await session.refresh(project)
    documents = await documents_for_project(session, project.id)
    documents.sort(key=lambda item: item.created_at or datetime.min.replace(tzinfo=timezone.utc), reverse=True)
    by_document = await project_ids_by_document(session)
    return ProjectDetail(
        id=project.id,
        title=project.title,
        created_at=project.created_at,
        last_opened_at=project.last_opened_at,
        documents=[
            to_summary(document, by_document.get(document.id, [])) for document in documents
        ],
    )


@router.patch("/{project_id}", response_model=ProjectSummary)
async def rename_project(
    project_id: uuid.UUID,
    body: ProjectRename,
    session: AsyncSession = Depends(get_session),
):
    project = await get_project_or_404(session, project_id)
    title = body.title.strip()
    if not title:
        return JSONResponse(
            status_code=422,
            content={"error": "invalid_title", "message": "Name cannot be empty."},
        )
    if len(title) > 200:
        return JSONResponse(
            status_code=422,
            content={"error": "invalid_title", "message": "Name must be 200 characters or fewer."},
        )
    project.title = title
    await session.commit()
    await session.refresh(project)
    return to_project_summary(project)


@router.delete("/{project_id}", status_code=204)
async def delete_project(project_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    project = await get_project_or_404(session, project_id)
    await _delete_project_tree(session, project)
    await session.commit()
    return Response(status_code=204)


@router.post("/{project_id}/papers", response_model=list[DocumentSummary])
async def add_project_papers(
    project_id: uuid.UUID, body: ProjectPapersAdd, session: AsyncSession = Depends(get_session)
):
    """Library papers into this project, from the Add paper dialog's From
    your library tab (specs/014, User Story 2). Nothing is processed again:
    a ready paper is ready here at once. Papers already in the project stay
    as they are; nothing is added if one is unknown. Returns the papers
    asked for, in that order."""
    await get_project_or_404(session, project_id)
    wanted = list(dict.fromkeys(body.document_ids))
    papers = [await session.get(Document, document_id) for document_id in wanted]
    if any(paper is None for paper in papers):
        return JSONResponse(
            status_code=422,
            content={
                "error": "unknown_paper",
                "message": "One of those papers is no longer in your library.",
            },
        )
    for paper in papers:
        await add_to_project(session, project_id, paper.id)
    await session.commit()
    by_document = await project_ids_by_document(session)
    return [to_summary(paper, by_document.get(paper.id, [])) for paper in papers]


@router.delete("/{project_id}/papers/{document_id}", status_code=204)
async def remove_project_paper(
    project_id: uuid.UUID, document_id: uuid.UUID, session: AsyncSession = Depends(get_session)
):
    """Take a paper out of this project only: it stays in the library, in any
    other project, with its highlights and notes (specs/014, FR-004)."""
    await get_project_or_404(session, project_id)
    if not await remove_from_project(session, project_id, document_id):
        raise HTTPException(status_code=404, detail="Paper not found in this project")
    await session.commit()
    return Response(status_code=204)


@router.get("/{project_id}/documents", response_model=list[DocumentSummary])
async def list_project_documents(project_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    await get_project_or_404(session, project_id)
    documents = await documents_for_project(session, project_id)
    documents.sort(key=lambda item: item.created_at or datetime.min.replace(tzinfo=timezone.utc), reverse=True)
    by_document = await project_ids_by_document(session)
    return [to_summary(document, by_document.get(document.id, [])) for document in documents]


@router.post("/{project_id}/documents", status_code=201, response_model=DocumentSummary)
async def upload_project_document(
    project_id: uuid.UUID,
    file: UploadFile | None = File(default=None),
    url: str | None = Form(default=None),
    session: AsyncSession = Depends(get_session),
):
    project = await get_project_or_404(session, project_id)
    return await ingest_upload(session, project, file, url)


async def _delete_project_tree(session: AsyncSession, project: Project) -> None:
    from pathlib import Path

    notes = await rows_for(session, Note, "project_id", project.id)
    for note in notes:
        proposal = await session.get(NoteProposal, note.id)
        if proposal is not None:
            await session.delete(proposal)
        await session.delete(note)

    articles = await rows_for(session, Article, "project_id", project.id)
    for article in articles:
        proposal = await session.get(ArticleProposal, article.id)
        if proposal is not None:
            await session.delete(proposal)
        report = await session.get(EvaluationReport, article.id)
        if report is not None:
            await session.delete(report)
        await session.delete(article)

    chat_turns = await rows_for(session, ChatTurn, "project_id", project.id)
    for turn in chat_turns:
        for image in turn.images or []:
            if isinstance(image, dict) and image.get("path"):
                Path(image["path"]).unlink(missing_ok=True)
        await session.delete(turn)

    # Its papers stay in the library: only its memberships go (spec 014, FR-005).
    for row in await rows_for(session, ProjectPaper, "project_id", project.id):
        await session.delete(row)

    await session.delete(project)
