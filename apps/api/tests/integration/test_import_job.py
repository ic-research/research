"""Running an import (specs/015-reference-manager-import, T006, plan.md
decisions 4 to 7). Imports are set up through the routes, then the job runs
directly; the network and the ingestion queue are fakes."""

import hashlib
import json
import uuid
from pathlib import Path

import fitz
import pytest

from app.imports import job
from app.imports.files import entry_file
from app.ingestion.importer import ImportedPaper, ImportFailed, ImportPlan
from app.models.category import Category, PaperCategory
from app.models.document import Document
from app.models.library_import import LibraryImport, LibraryImportEntry
from app.models.paper_note import PaperNote
from tests.factories import make_document

FIXTURES = Path(__file__).resolve().parent.parent / "fixtures" / "imports"
ATTENTION_PDF = "My Library/files/12/Vaswani et al. - 2023 - Attention Is All You Need.pdf"
HE_PDF = "My Library/files/15/He et al. - 2016 - Deep Residual Learning for Image Recognition.pdf"
RDF_PDF = "files/12/Vaswani et al. - 2017 - Attention Is All You Need.pdf"


def pdf(text: str) -> bytes:
    document = fitz.open()
    document.new_page().insert_text((72, 72), text)
    return document.tobytes()


ATTENTION, RESNET = pdf("Attention Is All You Need"), pdf("Deep Residual Learning")


def listed(path: str, data: bytes) -> dict:
    return {"path": path, "size": len(data), "sha256": hashlib.sha256(data).hexdigest()}


class Online:
    """Spec 009's resolve and download, faked: a copy for each identifier in
    `copies`, ImportFailed for the rest."""

    def __init__(self, monkeypatch, copies: dict[str, ImportedPaper]):
        self.copies, self.asked = copies, []

        async def resolve(reference):
            self.asked.append(reference.arxiv_id or reference.doi)
            return ImportPlan(
                source="arxiv" if reference.arxiv_id else "doi",
                arxiv_id=reference.arxiv_id,
                doi=reference.doi,
            )

        async def download(plan):
            found = self.copies.get(plan.arxiv_id or plan.doi)
            if found is None:
                raise ImportFailed(
                    "no_open_copy",
                    "Couldn't find a copy of this paper that can be downloaded automatically.",
                    404,
                )
            return found

        monkeypatch.setattr(job, "resolve_import", resolve)
        monkeypatch.setattr(job, "download_import", download)


@pytest.fixture
def processing(monkeypatch):
    """Ingestion jobs queued for new papers, and imports queued, recorded."""
    queued = {"papers": [], "imports": []}

    async def paper(document_id, data, filename):
        queued["papers"].append(filename)

    async def an_import(import_id):
        queued["imports"].append(import_id)

    monkeypatch.setattr("app.api.documents.enqueue_ingestion_job", paper)
    monkeypatch.setattr("app.api.imports.enqueue_import", an_import)
    monkeypatch.setattr(job, "enqueue_import", an_import)
    return queued


async def started(client, name, fixture, files=(), target=None) -> uuid.UUID:
    summary = (
        await client.post(
            "/api/imports",
            files={"export": (name, (FIXTURES / fixture).read_bytes())},
            data={"manifest": json.dumps([listed(path, data) for path, data in files])},
        )
    ).json()
    for path, data in files:
        if path in summary["needed_files"]:
            await client.put(
                f"/api/imports/{summary['id']}/files",
                data={"path": path},
                files={"file": ("x.pdf", data, "application/pdf")},
            )
    response = await client.post(
        f"/api/imports/{summary['id']}/start", json={"unfiled_target": target}
    )
    assert response.status_code == 200, response.text
    return uuid.UUID(summary["id"])


def of(fake_session, model):
    return [o for o in fake_session._objects.values() if isinstance(o, model)]


def entries(fake_session, import_id) -> list[LibraryImportEntry]:
    rows = [e for e in of(fake_session, LibraryImportEntry) if e.import_id == import_id]
    return sorted(rows, key=lambda e: e.position)


def paper_titled(fake_session, title) -> Document:
    [found] = [d for d in of(fake_session, Document) if d.title == title]
    return found


def filed(fake_session, document) -> set[str]:
    names = {c.id: c for c in of(fake_session, Category)}
    out = set()
    for link in of(fake_session, PaperCategory):
        if link.document_id == document.id:
            category = names[link.category_id]
            parent = names.get(category.parent_id)
            out.add(f"{parent.name} › {category.name}" if parent else category.name)
    return out


KERNELS = "Learning with Kernels: Support Vector Machines, Regularization, Optimization, and Beyond"


def kernels_copy() -> ImportedPaper:
    return ImportedPaper(
        data=pdf("Learning with Kernels"),
        title="Learning with Kernels",
        filename="10.7551-mitpress-4175.001.0001.pdf",
        arxiv_id=None,
        doi="10.7551/mitpress/4175.001.0001",
        authors=[{"family": "Someone", "given": "Else"}],
        year=2001,
        venue="The MIT Press",
        abstract="Found online.",
    )


# --- A Zotero folder, end to end ------------------------------------------------------


async def test_a_zotero_folder_is_imported(client, fake_session, processing, monkeypatch):
    online = Online(monkeypatch, {"10.7551/mitpress/4175.001.0001": kernels_copy()})
    import_id = await started(
        client,
        "My Library.bib",
        "zotero.bib",
        [(ATTENTION_PDF, ATTENTION), (HE_PDF, RESNET)],
        target={"new_category": "From Zotero"},
    )

    await job.process_import(fake_session, import_id)

    library_import = await fake_session.get(LibraryImport, import_id)
    assert library_import.status == "finished"
    assert library_import.finished_at is not None
    outcomes = [(e.title, e.outcome) for e in entries(fake_session, import_id)]
    assert outcomes == [
        ("Attention Is All You Need", "imported"),
        ("Deep Residual Learning for Image Recognition", "imported"),
        (KERNELS, "imported"),
        ("WHO Guidelines on Physical Activity & Sedentary Behaviour", "not_imported"),
        ("A Recipe for Training Neural Networks", "not_imported"),
        (None, "not_imported"),
    ]
    # Processed as uploads are, from the export's PDFs and the copy found online.
    assert sorted(processing["papers"]) == sorted(
        [
            "Vaswani et al. - 2023 - Attention Is All You Need.pdf",
            "He et al. - 2016 - Deep Residual Learning for Image Recognition.pdf",
            "10.7551-mitpress-4175.001.0001.pdf",
        ]
    )
    assert online.asked == ["10.7551/mitpress/4175.001.0001"]
    attention = paper_titled(fake_session, "Attention Is All You Need")
    assert attention.content_sha256 == hashlib.sha256(ATTENTION).hexdigest()
    # BibTeX has no folders: the chosen category, and the tags under Tags.
    assert filed(fake_session, attention) == {
        "From Zotero",
        "Tags › Computer Science - Computation and Language",
        "Tags › Computer Science - Machine Learning",
    }
    assert filed(fake_session, paper_titled(fake_session, KERNELS)) == {"From Zotero"}
    # The uploads are gone once it's done.
    assert not any(entry_file(import_id, e.id).exists() for e in entries(fake_session, import_id))


async def test_the_exports_details_come_first_and_lookups_fill_gaps(
    client, fake_session, processing, monkeypatch
):
    Online(monkeypatch, {"10.7551/mitpress/4175.001.0001": kernels_copy()})
    import_id = await started(client, "My Library.bib", "zotero.bib", [(ATTENTION_PDF, ATTENTION)])

    await job.process_import(fake_session, import_id)

    attention = paper_titled(fake_session, "Attention Is All You Need")
    # Every detail the export had (SC-005).
    assert attention.authors == [
        {"family": "Vaswani", "given": "Ashish"},
        {"family": "Shazeer", "given": "Noam"},
        {"family": "Parmar", "given": "Niki"},
    ]
    assert (attention.year, attention.doi, attention.arxiv_id) == (
        2023,
        "10.48550/arxiv.1706.03762",
        "1706.03762",
    )
    assert attention.abstract.startswith("The dominant sequence transduction")
    # No venue in the export: left unknown, for spec 011's lookup to fill.
    assert attention.venue is None
    kernels = paper_titled(fake_session, KERNELS)
    # The export's title, authors and year; the copy found online fills the venue and abstract.
    assert kernels.authors == [
        {"family": "Schölkopf", "given": "Bernhard"},
        {"family": "Smola", "given": "Alexander J."},
    ]
    assert (kernels.year, kernels.venue, kernels.abstract) == (
        2002,
        "The MIT Press",
        "Found online.",
    )


# --- Mendeley: found online or reported ------------------------------------------------------


async def test_mendeley_entries_found_online_or_reported(
    client, fake_session, processing, monkeypatch
):
    found = ImportedPaper(
        data=pdf("AlphaFold"),
        title="AlphaFold",
        filename="alphafold.pdf",
        arxiv_id=None,
        doi="10.1038/s41586-021-03819-2",
    )
    Online(monkeypatch, {"10.1038/s41586-021-03819-2": found})
    import_id = await started(client, "mendeley.bib", "mendeley.bib")

    await job.process_import(fake_session, import_id)

    by_title = {e.title: e for e in entries(fake_session, import_id)}
    assert (
        by_title["Highly accurate protein structure prediction with AlphaFold"].outcome
        == "imported"
    )
    for title in (
        "Attention Is All You Need",
        "The Era of 1-bit LLMs: All Large Language Models are in 1.58 Bits",
    ):
        assert (by_title[title].outcome, by_title[title].outcome_reason) == (
            "not_imported",
            "Couldn't find a copy of this paper that can be downloaded automatically.",
        )
    assert by_title["A chapter without an identifier"].outcome == "not_imported"
    # Every entry is accounted for (SC-002).
    assert all(e.outcome != "pending" for e in by_title.values())


# --- Collections, notes and tags -------------------------------------------------------------


async def test_zotero_collections_notes_and_tags_come_across(
    client, fake_session, processing, monkeypatch
):
    Online(monkeypatch, {})
    existing = Category(id=uuid.uuid4(), name="reading list")
    fake_session.add(existing)
    import_id = await started(client, "zotero.rdf", "zotero.rdf", [(RDF_PDF, ATTENTION)])

    await job.process_import(fake_session, import_id)

    attention = paper_titled(fake_session, "Attention Is All You Need")
    # Quantization › Ternary › 2024 folds into Ternary; "reading list" is reused.
    assert filed(fake_session, attention) == {
        "Quantization › Ternary",
        "reading list",
        "Tags › transformers",
        "Tags › Computer Science - Machine Learning",
    }
    assert len([c for c in of(fake_session, Category) if c.name.lower() == "reading list"]) == 1
    note = await fake_session.get(PaperNote, attention.id)
    assert note.content.startswith("From zotero.rdf (imported ")
    assert note.content.endswith(
        "Check the warm-up schedule.\n\n- Compare with the ternary run\n- Label smoothing\n"
    )


async def test_notes_go_after_the_papers_own(client, fake_session, processing, monkeypatch):
    Online(monkeypatch, {})
    mine = make_document(fake_session, title="Attention (mine)", arxiv_id="1706.03762")
    fake_session.add(PaperNote(document_id=mine.id, content="My own thoughts."))
    import_id = await started(client, "zotero.rdf", "zotero.rdf", [(RDF_PDF, ATTENTION)])

    await job.process_import(fake_session, import_id)

    note = await fake_session.get(PaperNote, mine.id)
    assert note.content.startswith("My own thoughts.\n\nFrom zotero.rdf (imported ")
    # Matched: the paper keeps its own details, and is filed and noted all the same.
    assert mine.title == "Attention (mine)"
    assert "Quantization › Ternary" in filed(fake_session, mine)


# --- Twice -------------------------------------------------------------------------------------


async def test_importing_the_same_export_twice_adds_nothing(
    client, fake_session, processing, monkeypatch
):
    Online(monkeypatch, {})
    first = await started(client, "zotero.rdf", "zotero.rdf", [(RDF_PDF, ATTENTION)])
    await job.process_import(fake_session, first)
    papers = len(of(fake_session, Document))
    categories = len(of(fake_session, Category))
    links = len(of(fake_session, PaperCategory))
    notes = [n.content for n in of(fake_session, PaperNote)]

    second = await started(client, "zotero.rdf", "zotero.rdf", [(RDF_PDF, ATTENTION)])
    await job.process_import(fake_session, second)

    # SC-001: no paper, category, filing or note the second time.
    assert len(of(fake_session, Document)) == papers
    assert len(of(fake_session, Category)) == categories
    assert len(of(fake_session, PaperCategory)) == links
    assert [n.content for n in of(fake_session, PaperNote)] == notes
    attention = entries(fake_session, second)[0]
    assert (attention.plan, attention.outcome) == ("matches_library", "matched")


async def test_a_repeat_within_the_export_is_one_paper_filed_twice(
    client, fake_session, processing, monkeypatch
):
    found = ImportedPaper(
        data=pdf("AlphaFold"),
        title="AlphaFold",
        filename="a.pdf",
        arxiv_id=None,
        doi="10.1038/test-1",
    )
    Online(monkeypatch, {"10.1038/test-1": found})
    export = (
        b"@article{a, title={AlphaFold}, doi={10.1038/test-1}, keywords={first}}\n"
        b"@article{b, title={AlphaFold again}, doi={10.1038/TEST-1}, keywords={second}}\n"
    )
    summary = (
        await client.post("/api/imports", files={"export": ("dupes.bib", export)}, data={})
    ).json()
    await client.post(f"/api/imports/{summary['id']}/start", json={})
    import_id = uuid.UUID(summary["id"])

    await job.process_import(fake_session, import_id)

    first, second = entries(fake_session, import_id)
    assert (first.outcome, second.outcome) == ("imported", "matched")
    assert second.document_id == first.document_id
    assert len(of(fake_session, Document)) == 1
    paper = await fake_session.get(Document, first.document_id)
    assert filed(fake_session, paper) == {"Tags › first", "Tags › second"}


async def test_a_repeat_gets_the_paper_its_earlier_entry_matched(
    client, fake_session, processing, monkeypatch
):
    online = Online(monkeypatch, {})
    # In the library by its arXiv ID only.
    mine = make_document(fake_session, title="AlphaFold (mine)", arxiv_id="2101.00001")
    export = (
        b"@article{a, title={AlphaFold}, doi={10.1038/test-1}, eprint={2101.00001},"
        b" archiveprefix={arXiv}}\n"
        b"@article{b, title={AlphaFold again}, doi={10.1038/test-1}}\n"
    )
    summary = (
        await client.post("/api/imports", files={"export": ("dupes.bib", export)}, data={})
    ).json()
    await client.post(f"/api/imports/{summary['id']}/start", json={})
    import_id = uuid.UUID(summary["id"])

    await job.process_import(fake_session, import_id)

    first, second = entries(fake_session, import_id)
    assert second.plan == "matches_entry"
    # Its DOI alone wouldn't find the paper: the earlier entry's match is used.
    assert [(e.outcome, e.document_id) for e in (first, second)] == [("matched", mine.id)] * 2
    assert online.asked == []


async def test_a_copy_found_online_thats_already_in_the_library_is_matched(
    client, fake_session, processing, monkeypatch
):
    same_file = pdf("Already here")
    by_id = make_document(fake_session, title="Found by its arXiv ID", arxiv_id="2101.00002")
    by_file = make_document(
        fake_session,
        title="Found by its file",
        content_sha256=hashlib.sha256(same_file).hexdigest(),
    )
    downloads = []

    async def resolve(reference):
        # The DOI resolves to an arXiv paper the export didn't name.
        arxiv_id = "2101.00002" if reference.doi == "10.5555/one" else None
        return ImportPlan(source="doi", arxiv_id=arxiv_id, doi=reference.doi)

    async def download(plan):
        downloads.append(plan.doi)
        return ImportedPaper(data=same_file, title="x", filename="x.pdf", arxiv_id=None, doi=None)

    monkeypatch.setattr(job, "resolve_import", resolve)
    monkeypatch.setattr(job, "download_import", download)
    export = (
        b"@article{a, title={One}, doi={10.5555/one}}\n"
        b"@article{b, title={Two}, doi={10.5555/two}}\n"
    )
    summary = (
        await client.post("/api/imports", files={"export": ("found.bib", export)}, data={})
    ).json()
    await client.post(f"/api/imports/{summary['id']}/start", json={})
    import_id = uuid.UUID(summary["id"])

    await job.process_import(fake_session, import_id)

    one, two = entries(fake_session, import_id)
    assert (one.outcome, one.document_id) == ("matched", by_id.id)
    assert (two.outcome, two.document_id) == ("matched", by_file.id)
    # Matched by its arXiv ID before anything was downloaded.
    assert downloads == ["10.5555/two"]
    assert len(of(fake_session, Document)) == 2
    assert processing["papers"] == []


async def test_entries_in_no_collection_go_to_the_chosen_category(
    client, fake_session, processing, monkeypatch
):
    pile = ImportedPaper(
        data=pdf("The Pile"), title="The Pile", filename="pile.pdf", arxiv_id=None, doi=None
    )
    Online(monkeypatch, {"10.5555/pile.2020": pile})
    unfiled = Category(id=uuid.uuid4(), name="Inbox")
    fake_session.add(unfiled)
    import_id = await started(
        client,
        "zotero.rdf",
        "zotero.rdf",
        [(RDF_PDF, ATTENTION)],
        target={"category_id": str(unfiled.id)},
    )

    await job.process_import(fake_session, import_id)

    assert filed(fake_session, paper_titled(fake_session, "An Item in No Collection")) == {"Inbox"}
    # In collections of its own: not in the chosen category.
    assert "Inbox" not in filed(
        fake_session, paper_titled(fake_session, "Attention Is All You Need")
    )
    assert len([c for c in of(fake_session, Category) if c.name == "Inbox"]) == 1


async def test_a_paper_added_since_the_summary_is_matched(
    client, fake_session, processing, monkeypatch
):
    Online(monkeypatch, {})
    import_id = await started(client, "zotero.rdf", "zotero.rdf", [(RDF_PDF, ATTENTION)])
    # Added by hand while the import waited.
    meanwhile = make_document(fake_session, title="Attention", arxiv_id="1706.03762")

    await job.process_import(fake_session, import_id)

    attention = entries(fake_session, import_id)[0]
    assert (attention.outcome, attention.document_id) == ("matched", meanwhile.id)
    assert processing["papers"] == []


# --- Failures, resuming and cancelling -------------------------------------------------------


async def test_one_entry_failing_doesnt_stop_the_rest(
    client, fake_session, processing, monkeypatch
):
    Online(monkeypatch, {})
    real_store = job.store_and_enqueue

    async def flaky(session, data, filename, title, *args, **kwargs):
        if title == "Attention Is All You Need":
            raise RuntimeError("disk full")
        return await real_store(session, data, filename, title, *args, **kwargs)

    monkeypatch.setattr(job, "store_and_enqueue", flaky)
    import_id = await started(
        client, "My Library.bib", "zotero.bib", [(ATTENTION_PDF, ATTENTION), (HE_PDF, RESNET)]
    )

    await job.process_import(fake_session, import_id)

    attention, resnet = entries(fake_session, import_id)[:2]
    assert (attention.outcome, attention.outcome_reason) == (
        "not_imported",
        "Something went wrong adding this entry.",
    )
    assert resnet.outcome == "imported"
    assert (await fake_session.get(LibraryImport, import_id)).status == "finished"


async def test_a_refused_pdf_says_why(client, fake_session, processing, monkeypatch):
    Online(monkeypatch, {})
    monkeypatch.setattr("app.api.documents._estimate_page_count", lambda data, name: 250)
    import_id = await started(client, "My Library.bib", "zotero.bib", [(ATTENTION_PDF, ATTENTION)])

    await job.process_import(fake_session, import_id)

    attention = entries(fake_session, import_id)[0]
    assert (attention.outcome, attention.outcome_reason) == (
        "not_imported",
        "Document exceeds the 100-page limit.",
    )


async def test_an_upload_gone_before_its_turn_says_so(
    client, fake_session, processing, monkeypatch
):
    Online(monkeypatch, {})
    import_id = await started(client, "My Library.bib", "zotero.bib", [(ATTENTION_PDF, ATTENTION)])
    attention = entries(fake_session, import_id)[0]
    entry_file(import_id, attention.id).unlink()

    await job.process_import(fake_session, import_id)

    assert (attention.outcome, attention.outcome_reason) == (
        "not_imported",
        "Its PDF wasn't uploaded.",
    )


async def test_a_restarted_import_resumes_where_it_stopped(
    client, fake_session, processing, monkeypatch
):
    Online(monkeypatch, {})
    import_id = await started(
        client, "My Library.bib", "zotero.bib", [(ATTENTION_PDF, ATTENTION), (HE_PDF, RESNET)]
    )
    # The worker stopped after the first entry.
    done = make_document(fake_session, title="Done before the restart")
    attention = entries(fake_session, import_id)[0]
    attention.outcome, attention.document_id = "imported", done.id

    # On its start, the worker queues running imports again.
    async def worker_session():
        yield fake_session

    monkeypatch.setattr("app.ingestion.job.get_session_for_job", worker_session)
    finished = LibraryImport(
        id=uuid.uuid4(), source_name="old.bib", format="bibtex", status="finished"
    )
    fake_session.add(finished)
    processing["imports"].clear()
    await job.resume_imports({})
    assert processing["imports"] == [import_id]
    await job.process_import(fake_session, import_id)

    # The first entry isn't added again; the second is.
    assert attention.document_id == done.id
    assert [d.title for d in of(fake_session, Document) if d.title.startswith("Attention")] == []
    assert entries(fake_session, import_id)[1].outcome == "imported"


async def test_a_cancelled_import_stops_before_its_next_entry(
    client, fake_session, processing, monkeypatch
):
    Online(monkeypatch, {})
    import_id = await started(
        client, "My Library.bib", "zotero.bib", [(ATTENTION_PDF, ATTENTION), (HE_PDF, RESNET)]
    )
    real_store = job.store_and_enqueue

    async def then_cancel(session, *args, **kwargs):
        stored = await real_store(session, *args, **kwargs)
        # Cancel pressed while the first entry was being added.
        await client.post(f"/api/imports/{import_id}/cancel")
        return stored

    monkeypatch.setattr(job, "store_and_enqueue", then_cancel)

    await job.process_import(fake_session, import_id)

    outcomes = [e.outcome for e in entries(fake_session, import_id)]
    # The entry under way finishes; the rest never start.
    assert outcomes[:3] == ["imported", "not_started", "not_started"]
    assert (await fake_session.get(LibraryImport, import_id)).status == "cancelled"
    assert not any(entry_file(import_id, e.id).exists() for e in entries(fake_session, import_id))


async def test_a_job_for_a_cancelled_import_only_tidies_up(client, fake_session, processing):
    import_id = await started(client, "My Library.bib", "zotero.bib", [(ATTENTION_PDF, ATTENTION)])
    await client.post(f"/api/imports/{import_id}/cancel")
    stored = entry_file(import_id, entries(fake_session, import_id)[0].id)
    assert stored.exists()

    await job.process_import(fake_session, import_id)

    assert not stored.exists()
    assert of(fake_session, Document) == []


# --- Categories left empty ----------------------------------------------------------------------


def category_names(fake_session) -> set[str]:
    names = {c.id: c for c in of(fake_session, Category)}
    return {
        f"{names[c.parent_id].name} › {c.name}" if c.parent_id else c.name for c in names.values()
    }


async def test_categories_left_empty_are_removed_at_the_end(
    client, fake_session, processing, monkeypatch
):
    # No copies online: AlphaFold and the item in no collection never come.
    Online(monkeypatch, {})
    import_id = await started(
        client,
        "zotero.rdf",
        "zotero.rdf",
        [(RDF_PDF, ATTENTION)],
        target={"new_category": "From Zotero"},
    )

    await job.process_import(fake_session, import_id)

    # Made for AlphaFold's tag and the unfiled item: gone. Quantization keeps
    # its subcategory, and Tags its other tags.
    assert category_names(fake_session) == {
        "Quantization",
        "Quantization › Ternary",
        "Reading list",
        "Tags",
        "Tags › transformers",
        "Tags › Computer Science - Machine Learning",
    }
    assert (await fake_session.get(LibraryImport, import_id)).made_category_ids == []


async def test_categories_an_import_reused_stay_even_when_empty(
    client, fake_session, processing, monkeypatch
):
    Online(monkeypatch, {})
    tags = Category(id=uuid.uuid4(), name="Tags")
    folding = Category(id=uuid.uuid4(), name="Protein folding", parent_id=tags.id)
    unfiled = Category(id=uuid.uuid4(), name="From Zotero")
    for category in (tags, folding, unfiled):
        fake_session.add(category)
    import_id = await started(
        client,
        "zotero.rdf",
        "zotero.rdf",
        [(RDF_PDF, ATTENTION)],
        target={"new_category": "from zotero"},
    )

    await job.process_import(fake_session, import_id)

    names = category_names(fake_session)
    assert {"Tags › Protein folding", "From Zotero"} <= names
    assert "Tags › protein folding" not in names


async def test_tidying_waits_until_no_import_is_running(
    client, fake_session, processing, monkeypatch
):
    Online(monkeypatch, {})
    first = await started(client, "zotero.rdf", "zotero.rdf", [(RDF_PDF, ATTENTION)])
    second = await started(client, "mendeley.bib", "mendeley.bib")

    await job.process_import(fake_session, first)

    # The second may yet file into what the first made.
    assert "Tags › protein folding" in category_names(fake_session)
    assert (await fake_session.get(LibraryImport, first)).made_category_ids != []

    await job.process_import(fake_session, second)

    # The last to finish tidies for both.
    assert "Tags › protein folding" not in category_names(fake_session)
    assert (await fake_session.get(LibraryImport, first)).made_category_ids == []


async def test_a_restarted_import_still_removes_what_it_made(
    client, fake_session, processing, monkeypatch
):
    Online(monkeypatch, {})
    import_id = await started(client, "zotero.rdf", "zotero.rdf", [(RDF_PDF, ATTENTION)])
    library_import = await fake_session.get(LibraryImport, import_id)
    # The worker made the categories, then stopped.
    rows = await job.import_rows(fake_session, import_id)
    await job._ensure_categories(fake_session, library_import, rows)

    # Started again, the categories are already there to reuse.
    await job.process_import(fake_session, import_id)

    assert "Tags › protein folding" not in category_names(fake_session)


async def test_a_category_emptied_by_hand_later_stays(
    client, fake_session, processing, monkeypatch
):
    Online(monkeypatch, {})
    first = await started(client, "zotero.rdf", "zotero.rdf", [(RDF_PDF, ATTENTION)])
    await job.process_import(fake_session, first)
    # The researcher takes Attention out of Tags › transformers.
    transformers = next(c for c in of(fake_session, Category) if c.name == "transformers")
    for link in of(fake_session, PaperCategory):
        if link.category_id == transformers.id:
            await fake_session.delete(link)

    later = await started(client, "mendeley.bib", "mendeley.bib")
    await job.process_import(fake_session, later)

    assert "Tags › transformers" in category_names(fake_session)


async def test_an_import_cancelled_with_no_worker_is_tidied_when_one_starts(
    client, fake_session, processing, monkeypatch
):
    Online(monkeypatch, {})
    import_id = await started(client, "zotero.rdf", "zotero.rdf", [(RDF_PDF, ATTENTION)])
    library_import = await fake_session.get(LibraryImport, import_id)
    rows = await job.import_rows(fake_session, import_id)
    await job._ensure_categories(fake_session, library_import, rows)
    # The worker stopped; the import was cancelled before it came back.
    await client.post(f"/api/imports/{import_id}/cancel")

    async def worker_session():
        yield fake_session

    monkeypatch.setattr("app.ingestion.job.get_session_for_job", worker_session)
    await job.resume_imports({})

    assert "Tags › protein folding" not in category_names(fake_session)
    assert "Quantization" not in category_names(fake_session)


async def test_a_job_for_an_import_cancelled_meanwhile_tidies_up(
    client, fake_session, processing, monkeypatch
):
    Online(monkeypatch, {})
    import_id = await started(client, "zotero.rdf", "zotero.rdf", [(RDF_PDF, ATTENTION)])
    library_import = await fake_session.get(LibraryImport, import_id)
    rows = await job.import_rows(fake_session, import_id)
    # A first run made the categories and stopped; then Cancel was pressed.
    await job._ensure_categories(fake_session, library_import, rows)
    await client.post(f"/api/imports/{import_id}/cancel")

    # The job queued before the cancel still runs.
    await job.process_import(fake_session, import_id)

    assert "Tags › protein folding" not in category_names(fake_session)
    assert of(fake_session, Document) == []
