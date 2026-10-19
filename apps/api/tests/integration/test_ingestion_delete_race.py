"""A paper deleted while it's still being ingested must leave nothing behind
in the vector store: search would otherwise keep finding its passages
(found 2026-09-27 while drafting specs/010-cross-project-search: 21 orphaned
vectors from a paper deleted mid-ingestion).

The job is run for real against the fake session; parsing and embedding are
faked, and `vector_deletions` (tests/conftest.py) records whose vectors
were removed."""

import uuid

import pytest
from sqlalchemy.exc import IntegrityError

from app.ingestion import job as job_module
from app.models.chunk_ref import ChunkRef
from app.models.document import Document, IngestionStatus
from tests.factories import make_document


@pytest.fixture
def ingestion(monkeypatch, tmp_path, fake_session):
    """Runs the job with fake parsing and embedding. `during_embedding` runs
    inside the (slow, in reality) embedding step: the window a delete lands
    in."""
    monkeypatch.setattr(job_module, "_DOCUMENTS_DIR", tmp_path)

    async def no_refresh(session):
        return None

    monkeypatch.setattr(job_module, "refresh_provider_runtime", no_refresh)
    monkeypatch.setattr(job_module, "parse_document", lambda data, name: ("# Paper\n\nbody", 3))
    monkeypatch.setattr(
        job_module,
        "chunk_markdown",
        lambda markdown: [
            job_module.Chunk(text="first", index=0, source_locator="Intro"),
            job_module.Chunk(text="second", index=1, source_locator="Intro"),
        ],
    )

    async def session_scope():
        yield fake_session

    monkeypatch.setattr(job_module, "get_session_for_job", session_scope)

    async def run(document, during_embedding=None):
        async def fake_embed(document_id, chunks, project_id=None, targets=None):
            if during_embedding:
                await during_embedding()
            return [uuid.uuid4() for _ in chunks], targets or []  # vectors written

        monkeypatch.setattr(job_module, "embed_and_store_chunks", fake_embed)
        await job_module.run_ingestion({}, str(document.id), b"%PDF", "paper.pdf")

    return run


def chunk_refs(fake_session):
    return [o for o in fake_session._objects.values() if isinstance(o, ChunkRef)]


async def test_a_normal_ingestion_keeps_its_vectors(
    fake_session, ingestion, vector_deletions, tmp_path
):
    document = make_document(fake_session, ingestion_status=IngestionStatus.PROCESSING)

    await ingestion(document)

    assert document.ingestion_status == IngestionStatus.READY
    assert len(chunk_refs(fake_session)) == 2
    assert (tmp_path / f"{document.id}.md").exists()
    assert vector_deletions == []


async def test_a_paper_deleted_during_embedding_leaves_no_vectors(
    fake_session, ingestion, vector_deletions, tmp_path
):
    document = make_document(fake_session, ingestion_status=IngestionStatus.PROCESSING)

    async def delete_the_paper():
        await fake_session.delete(document)  # the researcher deletes it meanwhile

    await ingestion(document, during_embedding=delete_the_paper)

    assert vector_deletions == [document.id]
    assert chunk_refs(fake_session) == []
    assert not (tmp_path / f"{document.id}.md").exists()


async def test_a_paper_deleted_between_the_check_and_the_commit_leaves_no_vectors(
    fake_session, ingestion, vector_deletions, tmp_path, monkeypatch
):
    document = make_document(fake_session, ingestion_status=IngestionStatus.PROCESSING)
    rollbacks = []

    async def commit_after_concurrent_delete():
        # The delete committed just before ours: our save fails on the gone row.
        fake_session._objects.pop((Document, document.id), None)
        raise IntegrityError("INSERT INTO chunk_ref", {}, Exception("violates foreign key"))

    async def rollback():
        rollbacks.append(True)

    monkeypatch.setattr(fake_session, "commit", commit_after_concurrent_delete)
    monkeypatch.setattr(fake_session, "rollback", rollback)

    await ingestion(document)

    assert rollbacks == [True]
    assert vector_deletions == [document.id]
    assert not (tmp_path / f"{document.id}.md").exists()  # the file written before the commit


async def test_a_commit_failure_for_a_paper_that_still_exists_is_not_swallowed(
    fake_session, ingestion, vector_deletions, monkeypatch
):
    document = make_document(fake_session, ingestion_status=IngestionStatus.PROCESSING)

    async def failing_commit():
        raise IntegrityError("UPDATE document", {}, Exception("something else"))

    monkeypatch.setattr(fake_session, "commit", failing_commit)

    with pytest.raises(IntegrityError):
        await ingestion(document)
    assert vector_deletions == []  # the paper is still there; its vectors are kept


async def test_a_failed_ingestion_keeps_no_vectors(
    fake_session, ingestion, vector_deletions, monkeypatch
):
    document = make_document(fake_session, ingestion_status=IngestionStatus.PROCESSING)

    def chunks_then_crash(markdown):
        return [job_module.Chunk(text="only", index=0, source_locator="Intro")]

    monkeypatch.setattr(job_module, "chunk_markdown", chunks_then_crash)
    real_session_add = fake_session.add

    def add_that_crashes(obj):
        if isinstance(obj, ChunkRef):
            raise RuntimeError("disk full")  # fails after the vectors were written
        real_session_add(obj)

    monkeypatch.setattr(fake_session, "add", add_that_crashes)

    await ingestion(document)

    assert document.ingestion_status == IngestionStatus.FAILED
    assert vector_deletions == [document.id]


# --- The delete endpoints remove vectors only after committing ----------------


@pytest.fixture
def ordering(fake_session, monkeypatch, vector_deletions):
    """Records commits and vector removals in the order they happen."""
    from app.api import documents as documents_module
    from app.api import projects as projects_module

    events: list = []
    real_commit = fake_session.commit

    async def commit():
        events.append("commit")
        await real_commit()

    def remove_vectors(document_id):
        events.append(("vectors", document_id))
        vector_deletions.append(document_id)

    monkeypatch.setattr(fake_session, "commit", commit)
    monkeypatch.setattr(documents_module, "delete_document_points", remove_vectors)
    monkeypatch.setattr(projects_module, "delete_document_points", remove_vectors)
    return events


async def test_deleting_a_paper_removes_its_vectors_after_the_commit(
    client, fake_session, ordering
):
    document = make_document(fake_session)

    response = await client.delete(f"/api/documents/{document.id}")

    assert response.status_code == 204
    assert ordering == ["commit", ("vectors", document.id)]


async def test_deleting_a_project_removes_every_papers_vectors_after_the_commit(
    client, fake_session, ordering
):
    from tests.factories import make_project

    project = make_project(fake_session)
    first = make_document(fake_session, project=project)
    second = make_document(fake_session, project=project)

    response = await client.delete(f"/api/projects/{project.id}")

    assert response.status_code == 204
    assert ordering[0] == "commit"
    assert sorted(ordering[1:], key=str) == sorted(
        [("vectors", first.id), ("vectors", second.id)], key=str
    )
