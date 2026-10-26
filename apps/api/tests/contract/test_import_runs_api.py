"""Uploading an import's PDFs, starting, cancelling and reading it
(specs/015-reference-manager-import, T005, plan.md decision 8)."""

import hashlib
import json
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import fitz
import pytest

from app.imports.files import entry_file
from app.models.category import Category
from app.models.library_import import LibraryImport, LibraryImportEntry

FIXTURES = Path(__file__).resolve().parent.parent / "fixtures" / "imports"
ATTENTION_PDF = "My Library/files/12/Vaswani et al. - 2023 - Attention Is All You Need.pdf"
HE_PDF = "My Library/files/15/He et al. - 2016 - Deep Residual Learning for Image Recognition.pdf"


def pdf(text: str) -> bytes:
    document = fitz.open()
    document.new_page().insert_text((72, 72), text)
    return document.tobytes()


ATTENTION = pdf("Attention Is All You Need")
RESNET = pdf("Deep Residual Learning")


def listed(path: str, data: bytes) -> dict:
    return {"path": path, "size": len(data), "sha256": hashlib.sha256(data).hexdigest()}


@pytest.fixture
def enqueued(monkeypatch):
    queued: list = []

    async def record(import_id):
        queued.append(import_id)

    monkeypatch.setattr("app.api.imports.enqueue_import", record)
    return queued


async def summarised(client, files=((ATTENTION_PDF, ATTENTION), (HE_PDF, RESNET))) -> dict:
    response = await client.post(
        "/api/imports",
        files={"export": ("My Library.bib", (FIXTURES / "zotero.bib").read_bytes())},
        data={"manifest": json.dumps([listed(path, data) for path, data in files])},
    )
    assert response.status_code == 201, response.text
    return response.json()


async def upload(client, import_id, path: str, data: bytes):
    return await client.put(
        f"/api/imports/{import_id}/files",
        data={"path": path},
        files={"file": (Path(path).name, data, "application/pdf")},
    )


def entries(fake_session) -> list[LibraryImportEntry]:
    found = [o for o in fake_session._objects.values() if isinstance(o, LibraryImportEntry)]
    return sorted(found, key=lambda e: e.position)


# --- Uploading ------------------------------------------------------------------------


async def test_a_needed_pdf_is_stored_under_its_entry(client, fake_session):
    summary = await summarised(client)

    response = await upload(client, summary["id"], ATTENTION_PDF, ATTENTION)

    assert response.status_code == 200
    assert response.json() == {"path": ATTENTION_PDF, "remaining": 1}
    attention = entries(fake_session)[0]
    stored = entry_file(uuid.UUID(summary["id"]), attention.id)
    assert stored.read_bytes() == ATTENTION
    # Never under the export's own path.
    assert "Vaswani" not in str(stored)
    assert (await upload(client, summary["id"], HE_PDF, RESNET)).json()["remaining"] == 0


async def test_only_the_listed_pdfs_are_accepted(client, fake_session, monkeypatch):
    summary = await summarised(client)
    import_id = summary["id"]

    cases = [
        ("My Library/files/13/1706.html", ATTENTION, "not_needed"),
        (ATTENTION_PDF, b"<html>not a pdf</html>", "not_a_pdf"),
        # Another PDF than the one listed: the folder changed since.
        (ATTENTION_PDF, RESNET, "file_changed"),
    ]
    for path, data, error in cases:
        response = await upload(client, import_id, path, data)
        assert (response.status_code, response.json()["error"]) == (422, error), error

    monkeypatch.setattr("app.api.imports.MAX_PDF_BYTES", 100)
    response = await upload(client, import_id, ATTENTION_PDF, ATTENTION)
    assert (response.status_code, response.json()["error"]) == (422, "file_too_large")

    assert not any(entry_file(uuid.UUID(import_id), e.id).exists() for e in entries(fake_session))
    missing = await upload(client, uuid.uuid4(), ATTENTION_PDF, ATTENTION)
    assert missing.status_code == 404


# --- Starting -------------------------------------------------------------------------------


async def test_starting_settles_what_cant_be_imported_and_queues_the_rest(
    client, fake_session, enqueued
):
    summary = await summarised(client)
    await upload(client, summary["id"], ATTENTION_PDF, ATTENTION)
    # ResNet's PDF isn't uploaded; it has a DOI, so a free copy will be looked for.

    response = await client.post(
        f"/api/imports/{summary['id']}/start", json={"unfiled_target": None}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "running"
    assert body["started_at"] is not None
    assert enqueued == [uuid.UUID(summary["id"])]
    by_title = {e.title: e for e in entries(fake_session)}
    attention = by_title["Attention Is All You Need"]
    assert (attention.plan, attention.outcome) == ("export_pdf", "pending")
    resnet = by_title["Deep Residual Learning for Image Recognition"]
    assert (resnet.plan, resnet.outcome, resnet.pdf_path) == ("find_online", "pending", None)
    assert resnet.plan_reason == "Its PDF wasn't uploaded: a free copy will be looked for."
    who = by_title["WHO Guidelines on Physical Activity & Sedentary Behaviour"]
    assert (who.outcome, who.outcome_reason) == (
        "not_imported",
        "No PDF in the export, and no DOI or arXiv ID to find one.",
    )
    assert body["progress"] == {
        "pending": 3,
        "imported": 0,
        "matched": 0,
        "not_imported": 3,
        "not_started": 0,
    }


async def test_a_pdf_not_uploaded_without_an_identifier_isnt_imported(
    client, fake_session, enqueued
):
    export = b"@article{a, title={No identifier}, file={PDF:x.pdf:application/pdf}}"
    response = await client.post(
        "/api/imports",
        files={"export": ("one.bib", export)},
        data={"manifest": json.dumps([listed("x.pdf", ATTENTION)])},
    )
    import_id = response.json()["id"]

    await client.post(f"/api/imports/{import_id}/start", json={})

    [entry] = entries(fake_session)
    assert (entry.outcome, entry.outcome_reason) == (
        "not_imported",
        "Its PDF wasn't uploaded, and there's no DOI or arXiv ID to find one.",
    )


async def test_where_entries_in_no_collection_go(client, fake_session, enqueued):
    existing = Category(id=uuid.uuid4(), name="Reading list")
    fake_session.add(existing)
    targets = [
        ({"category_id": str(existing.id)}, {"category_id": str(existing.id)}),
        ({"new_category": "  From   Zotero "}, {"new_category": "From Zotero"}),
        (None, None),
    ]
    for sent, kept in targets:
        summary = await summarised(client)
        await client.post(f"/api/imports/{summary['id']}/start", json={"unfiled_target": sent})
        library_import = await fake_session.get(LibraryImport, uuid.UUID(summary["id"]))
        assert library_import.unfiled_target == kept


async def test_a_wrong_target_is_refused_and_nothing_starts(client, fake_session, enqueued):
    summary = await summarised(client)
    for target in (
        {"category_id": str(uuid.uuid4())},
        {"category_id": "not-an-id"},
        {"new_category": "   "},
        {"new_category": "x" * 101},
        {"somewhere": "else"},
    ):
        response = await client.post(
            f"/api/imports/{summary['id']}/start", json={"unfiled_target": target}
        )
        assert (response.status_code, response.json()["error"]) == (422, "invalid_target"), target
    library_import = await fake_session.get(LibraryImport, uuid.UUID(summary["id"]))
    assert library_import.status == "summarised"
    assert enqueued == []


async def test_an_import_starts_once(client, enqueued):
    summary = await summarised(client)
    first = await client.post(f"/api/imports/{summary['id']}/start", json={})
    again = await client.post(f"/api/imports/{summary['id']}/start", json={})
    assert first.status_code == 200
    assert (again.status_code, again.json()["error"]) == (409, "not_summarised")
    late = await upload(client, summary["id"], ATTENTION_PDF, ATTENTION)
    assert (late.status_code, late.json()["error"]) == (409, "not_summarised")
    assert len(enqueued) == 1


# --- Cancelling ------------------------------------------------------------------------------


async def test_cancelling_before_starting_removes_the_uploads(client, fake_session):
    summary = await summarised(client)
    await upload(client, summary["id"], ATTENTION_PDF, ATTENTION)
    stored = entry_file(uuid.UUID(summary["id"]), entries(fake_session)[0].id)
    assert stored.exists()

    response = await client.post(f"/api/imports/{summary['id']}/cancel")

    assert response.status_code == 200
    assert response.json()["status"] == "cancelled"
    assert {e.outcome for e in entries(fake_session)} == {"not_started"}
    assert not stored.exists()


async def test_cancelling_a_running_import_stops_what_hasnt_started(client, fake_session, enqueued):
    summary = await summarised(client)
    await upload(client, summary["id"], ATTENTION_PDF, ATTENTION)
    await client.post(f"/api/imports/{summary['id']}/start", json={})
    # The job has done the first entry.
    entries(fake_session)[0].outcome = "imported"

    body = (await client.post(f"/api/imports/{summary['id']}/cancel")).json()

    assert body["status"] == "cancelled"
    assert body["progress"]["imported"] == 1
    assert body["progress"]["pending"] == 0
    assert body["progress"]["not_started"] == 2
    assert body["progress"]["not_imported"] == 3
    # The job removes the uploads once it stops.
    assert entry_file(uuid.UUID(summary["id"]), entries(fake_session)[0].id).exists()

    again = await client.post(f"/api/imports/{summary['id']}/cancel")
    assert (again.status_code, again.json()["error"]) == (409, "already_finished")


# --- Reading -----------------------------------------------------------------------------------


async def test_an_import_is_read_with_its_entries_and_progress(client, fake_session, enqueued):
    summary = await summarised(client)
    await client.post(f"/api/imports/{summary['id']}/start", json={"unfiled_target": None})

    body = (await client.get(f"/api/imports/{summary['id']}")).json()

    assert body["id"] == summary["id"]
    assert body["counts"] == summary["counts"] | {"export_pdf": 0, "find_online": 3}
    assert [e["title"] for e in body["entries"]][:2] == [
        "Attention Is All You Need",
        "Deep Residual Learning for Image Recognition",
    ]
    assert body["entries"][0]["doi"] == "10.48550/arxiv.1706.03762"
    assert body["progress"]["not_imported"] == 3
    assert (await client.get(f"/api/imports/{uuid.uuid4()}")).status_code == 404


async def test_imports_are_listed_newest_first_with_progress(client, fake_session):
    older = await summarised(client)
    newer = await summarised(client)
    (await fake_session.get(LibraryImport, uuid.UUID(older["id"]))).created_at = datetime(
        2026, 10, 1, tzinfo=UTC
    )
    (await fake_session.get(LibraryImport, uuid.UUID(newer["id"]))).created_at = datetime(
        2026, 10, 1, tzinfo=UTC
    ) + timedelta(days=1)

    listing = (await client.get("/api/imports")).json()

    assert [i["id"] for i in listing] == [newer["id"], older["id"]]
    assert listing[0]["entries"] == 6
    assert listing[0]["progress"]["pending"] == 6
    assert listing[0]["source_name"] == "My Library.bib"
