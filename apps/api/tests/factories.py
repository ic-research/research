"""Shared model factories for API tests. FakeAsyncSession ignores SQL FKs, but
Document.project_id is required on the model after spec 005. A paper made in
a project is also a member of it (specs/014-paper-library), as uploads are."""
from app.models.document import Document, IngestionStatus
from app.models.project import Project
from app.models.project_paper import ProjectPaper


def make_project(fake_session, title: str = "Research project") -> Project:
    project = Project(title=title)
    fake_session.add(project)
    return project


def make_document(fake_session, project: Project | None = None, **kwargs) -> Document:
    if project is None:
        project = make_project(fake_session)
    values = dict(
        title="Sample Paper",
        source_filename="sample.pdf",
        file_size_bytes=1024,
        page_count=10,
        ingestion_status=IngestionStatus.READY,
        project_id=project.id,
    )
    values.update(kwargs)
    document = Document(**values)
    fake_session.add(document)
    fake_session.add(ProjectPaper(project_id=project.id, document_id=document.id))
    return document
