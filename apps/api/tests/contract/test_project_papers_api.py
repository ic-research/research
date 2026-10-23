"""Papers belong to the library and are members of projects
(specs/014-paper-library, FR-004 to FR-006, T003)."""

import uuid
from datetime import UTC, datetime

from app.models.article import Article
from app.models.category import Category, PaperCategory
from app.models.chunk_ref import ChunkRef
from app.models.document import Document
from app.models.note import Note
from app.models.paper_note import PaperNote
from app.models.pdf_highlight import PdfHighlight
from app.models.project_paper import ProjectPaper
from tests.factories import make_document, make_project


def _members(fake_session, document):
    return {
        o.project_id
        for o in fake_session._objects.values()
        if isinstance(o, ProjectPaper) and o.document_id == document.id
    }


def _in_second_project(fake_session, document):
    other = make_project(fake_session, title="Second")
    fake_session.add(ProjectPaper(project_id=other.id, document_id=document.id))
    return other


def _highlight(fake_session, document):
    fake_session.add(
        PdfHighlight(
            id=uuid.uuid4(),
            document_id=document.id,
            page_number=1,
            boxes=[],
            color="yellow",
            thickness=2,
        )
    )


async def test_removing_a_paper_from_a_project_keeps_it_everywhere_else(
    client, fake_session, vector_deletions
):
    first = make_project(fake_session, title="First")
    paper = make_document(fake_session, first)
    second = _in_second_project(fake_session, paper)
    _highlight(fake_session, paper)
    fake_session.add(PaperNote(document_id=paper.id, content="My notes."))

    response = await client.delete(f"/api/projects/{first.id}/papers/{paper.id}")

    assert response.status_code == 204
    assert _members(fake_session, paper) == {second.id}
    assert await fake_session.get(Document, paper.id) is paper
    assert any(isinstance(o, PdfHighlight) for o in fake_session._objects.values())
    assert await fake_session.get(PaperNote, paper.id) is not None
    assert vector_deletions == []
    # The project no longer lists it; the other still does.
    assert (await client.get(f"/api/projects/{first.id}")).json()["documents"] == []
    listed = (await client.get(f"/api/projects/{second.id}")).json()["documents"]
    assert [d["id"] for d in listed] == [str(paper.id)]
    assert listed[0]["project_ids"] == [str(second.id)]


async def test_removing_a_paper_that_isnt_in_the_project_is_a_404(client, fake_session):
    project = make_project(fake_session)
    elsewhere = make_document(fake_session)
    response = await client.delete(f"/api/projects/{project.id}/papers/{elsewhere.id}")
    assert response.status_code == 404
    assert _members(fake_session, elsewhere)  # untouched


async def test_deleting_a_paper_removes_it_from_everywhere(client, fake_session, vector_deletions):
    first = make_project(fake_session, title="First")
    paper = make_document(fake_session, first)
    _in_second_project(fake_session, paper)
    _highlight(fake_session, paper)
    category = Category(id=uuid.uuid4(), name="Quantization")
    fake_session.add(category)
    fake_session.add(PaperCategory(document_id=paper.id, category_id=category.id))
    fake_session.add(PaperNote(document_id=paper.id, content="My notes."))
    fake_session.add(ChunkRef(document_id=paper.id, chunk_index=0, text="t", source_locator="p.1"))

    response = await client.delete(f"/api/documents/{paper.id}")

    assert response.status_code == 204
    left = [
        o for o in fake_session._objects.values() if getattr(o, "document_id", None) == paper.id
    ]
    assert left == []
    assert await fake_session.get(Document, paper.id) is None
    # The category itself stays.
    assert await fake_session.get(Category, category.id) is category
    assert vector_deletions == [paper.id]


async def test_deleting_a_project_keeps_its_papers_in_the_library_and_other_projects(
    client, fake_session
):
    doomed = make_project(fake_session, title="Doomed")
    paper = make_document(fake_session, doomed)
    kept = _in_second_project(fake_session, paper)

    response = await client.delete(f"/api/projects/{doomed.id}")

    assert response.status_code == 204
    assert await fake_session.get(Document, paper.id) is paper
    assert _members(fake_session, paper) == {kept.id}


async def test_a_paper_reports_every_project_its_in(client, fake_session):
    first = make_project(fake_session, title="First")
    paper = make_document(fake_session, first)
    second = _in_second_project(fake_session, paper)
    detail = (await client.get(f"/api/documents/{paper.id}")).json()
    assert set(detail["project_ids"]) == {str(first.id), str(second.id)}


async def test_chat_is_ready_with_a_paper_that_is_only_a_member(client, fake_session, monkeypatch):
    from app.api import chat as chat_module

    owner = make_project(fake_session, title="Owner")
    paper = make_document(fake_session, owner)
    borrower = _in_second_project(fake_session, paper)
    seen = {}

    async def fake_run_explainer(document_ids, question, selected_text, **kwargs):
        seen["ids"] = document_ids
        return {"status": "complete", "answer": "Yes.", "cited_chunk_ids": []}

    monkeypatch.setattr(chat_module, "run_explainer", fake_run_explainer)
    response = await client.post(f"/api/projects/{borrower.id}/chat", json={"question": "Why?"})
    assert response.status_code == 200
    assert seen["ids"] == [paper.id]

    empty = make_project(fake_session, title="Empty")
    response = await client.post(f"/api/projects/{empty.id}/chat", json={"question": "Why?"})
    assert response.status_code == 409


async def test_quoting_into_notes_needs_the_paper_in_the_project(client, fake_session):
    project = make_project(fake_session)
    member = make_document(fake_session, project)
    outsider = make_document(fake_session)
    for document, status in ((member, 200), (outsider, 404)):
        response = await client.post(
            f"/api/projects/{project.id}/notes/quote",
            json={"document_id": str(document.id), "quoted_text": "Attention.", "page": 1},
        )
        assert response.status_code == status, response.text


async def test_a_citation_reads_as_removed_once_the_paper_leaves_the_project(client, fake_session):
    project = make_project(fake_session)
    paper = make_document(fake_session, project, title="Attention Is All You Need")
    content = (
        f'<p>Attention.<span class="citation" data-citation="1" data-doc="{paper.id}" '
        'data-page="3">[1]</span></p>'
    )
    fake_session.add(
        Article(
            project_id=project.id,
            title="Draft",
            content=content,
            references=[
                {
                    "number": 1,
                    "document_id": str(paper.id),
                    "page": 3,
                    "snippet": "",
                    "source_excerpt_id": None,
                }
            ],
            updated_at=datetime(2026, 10, 1, tzinfo=UTC),
        )
    )

    def entries():
        return client.get(f"/api/projects/{project.id}/article")

    before = (await entries()).json()["citation_display"]["entries"]
    assert [e["removed"] for e in before] == [False]

    await client.delete(f"/api/projects/{project.id}/papers/{paper.id}")
    after = (await entries()).json()["citation_display"]["entries"]
    assert [e["removed"] for e in after] == [True]
    # Still in the library.
    assert await fake_session.get(Document, paper.id) is paper


async def test_the_desk_counts_each_paper_once(client, fake_session):
    first = make_project(fake_session, title="First")
    shared = make_document(fake_session, first)
    _in_second_project(fake_session, shared)
    make_document(fake_session, first)
    fake_session.add(Note(project_id=first.id, content=""))

    desk = (await client.get("/api/desk")).json()
    assert desk["papers"] == 2
    by_title = {item["title"]: item["paper_count"] for item in desk["items"]}
    assert by_title == {"First": 2, "Second": 1}


def test_vectors_no_longer_carry_a_project():
    from app.ingestion.chunk import Chunk
    from app.ingestion.embed import _points

    [point] = _points(
        uuid.uuid4(), [uuid.uuid4()], [Chunk(text="t", index=0, source_locator="p.1")], [[0.1]]
    )
    assert "project_id" not in point.payload


async def test_removing_one_paper_leaves_the_projects_other_papers(client, fake_session):
    project = make_project(fake_session)
    leaving = make_document(fake_session, project, title="Leaving")
    staying = make_document(fake_session, project, title="Staying")

    await client.delete(f"/api/projects/{project.id}/papers/{leaving.id}")

    assert _members(fake_session, staying) == {project.id}
    assert _members(fake_session, leaving) == set()
