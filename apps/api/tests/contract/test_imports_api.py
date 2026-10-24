"""Summarising an import before anything is added (specs/015-reference-manager-
import, FR-002, T004, plan.md decisions 2 to 4 and 8)."""

import json
import uuid
from pathlib import Path

from app.models.category import Category
from app.models.document import Document
from app.models.library_import import LibraryImport, LibraryImportEntry
from tests.factories import make_document

FIXTURES = Path(__file__).resolve().parent.parent / "fixtures" / "imports"

ATTENTION_PDF = "My Library/files/12/Vaswani et al. - 2023 - Attention Is All You Need.pdf"
HE_PDF = "My Library/files/15/He et al. - 2016 - Deep Residual Learning for Image Recognition.pdf"
HE_SUPPLEMENT = "My Library/files/16/He et al. - 2016 - Supplementary Material.pdf"
SNAPSHOT = "My Library/files/13/1706.html"
KERNELS = "Learning with Kernels: Support Vector Machines, Regularization, Optimization, and Beyond"


def listed(path: str, sha: str | None = None, size: int = 250_000) -> dict:
    return {"path": path, "size": size, "sha256": sha or f"sha-{path}"}


ZOTERO_FOLDER = [listed(ATTENTION_PDF), listed(HE_PDF), listed(HE_SUPPLEMENT), listed(SNAPSHOT)]


async def summarise(client, name: str, files=(), data: bytes | None = None):
    content = data if data is not None else (FIXTURES / name).read_bytes()
    return await client.post(
        "/api/imports",
        files={"export": (name, content, "application/octet-stream")},
        data={"manifest": json.dumps(list(files))},
    )


def stored(fake_session, model):
    return [o for o in fake_session._objects.values() if isinstance(o, model)]


def entries_of(fake_session) -> list[LibraryImportEntry]:
    return sorted(stored(fake_session, LibraryImportEntry), key=lambda e: e.position)


# --- A Zotero folder ---------------------------------------------------------------


async def test_a_zotero_folder_is_planned_entry_by_entry(client, fake_session):
    response = await summarise(
        client, "My Library.bib", ZOTERO_FOLDER, (FIXTURES / "zotero.bib").read_bytes()
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert (body["source_name"], body["format"], body["status"]) == (
        "My Library.bib",
        "bibtex",
        "summarised",
    )
    assert body["counts"] == {
        "entries": 6,
        "export_pdf": 2,
        "find_online": 1,
        "matches_library": 0,
        "matches_entry": 0,
        "cannot_import": 3,
    }
    assert body["to_process"] == 3
    plans = [(e.title, e.plan) for e in entries_of(fake_session)]
    assert plans == [
        ("Attention Is All You Need", "export_pdf"),
        ("Deep Residual Learning for Image Recognition", "export_pdf"),
        (KERNELS, "find_online"),
        ("WHO Guidelines on Physical Activity & Sedentary Behaviour", "cannot_import"),
        ("A Recipe for Training Neural Networks", "cannot_import"),
        (None, "cannot_import"),
    ]
    attention, he = entries_of(fake_session)[:2]
    # Matched to the chosen files, inside the folder the browser names.
    assert attention.pdf_path == ATTENTION_PDF
    assert attention.pdf_sha256 == f"sha-{ATTENTION_PDF}"
    # The paper, not its supplement.
    assert he.pdf_path == HE_PDF
    assert body["needed_files"] == [ATTENTION_PDF, HE_PDF]
    # No folders in BibTeX: the three entries that will be imported take the
    # chosen category; the three that can't don't count.
    assert (body["has_folders"], body["unfiled_entries"]) == (False, 3)


async def test_what_cant_be_imported_says_why(client):
    body = (
        await summarise(
            client, "My Library.bib", ZOTERO_FOLDER, (FIXTURES / "zotero.bib").read_bytes()
        )
    ).json()
    reasons = {e["title"]: e["plan_reason"] for e in body["cannot_import"]}
    assert reasons == {
        "WHO Guidelines on Physical Activity & Sedentary Behaviour": (
            "No PDF in the export, and no DOI or arXiv ID to find one."
        ),
        "A Recipe for Training Neural Networks": (
            "No PDF in the export, and no DOI or arXiv ID to find one."
        ),
        None: "This BibTeX entry couldn't be read.",
    }


async def test_a_summary_adds_nothing_to_the_library(client, fake_session):
    await summarise(
        client,
        "zotero.rdf",
        [listed("files/12/Vaswani et al. - 2017 - Attention Is All You Need.pdf")],
    )

    assert stored(fake_session, Document) == []
    assert stored(fake_session, Category) == []
    [library_import] = stored(fake_session, LibraryImport)
    assert library_import.status == "summarised"
    assert {e.outcome for e in entries_of(fake_session)} == {"pending"}
    # The details are kept as read, for the import to use.
    attention = entries_of(fake_session)[0]
    assert attention.details["arxiv_id"] == "1706.03762"
    assert attention.details["authors"][0] == {"family": "Vaswani", "given": "Ashish"}
    assert attention.notes == [
        "Check the warm-up schedule.\n\n- Compare with the ternary run\n- Label smoothing"
    ]


# --- Mendeley, and PDFs not in the export ----------------------------------------------


async def test_mendeley_entries_are_looked_for_online_or_reported(client):
    body = (await summarise(client, "mendeley.bib")).json()
    assert body["counts"]["find_online"] == 3
    assert [e["title"] for e in body["cannot_import"]] == ["A chapter without an identifier"]
    assert body["needed_files"] == []


async def test_a_pdf_missing_from_the_chosen_files(client, fake_session):
    # Zotero's export names a PDF that wasn't chosen with it.
    body = (await summarise(client, "zotero.ris", [])).json()
    attention = entries_of(fake_session)[0]
    assert attention.plan == "find_online"
    assert (
        attention.plan_reason
        == "Its PDF isn't among the chosen files: a free copy will be looked for."
    )
    assert body["needed_files"] == []


async def test_an_absolute_path_matches_a_unique_file_name_only(client, fake_session):
    pdf = "Mendeley Desktop/He, Zhang - 2016 - Deep Residual Learning.pdf"
    await summarise(client, "mendeley-desktop.bib", [listed(pdf)])
    assert entries_of(fake_session)[0].pdf_path == pdf

    fake_session._objects.clear()
    # Two files with that name: no guess.
    await summarise(client, "mendeley-desktop.bib", [listed(f"a/{pdf}"), listed(f"b/{pdf}")])
    [he] = entries_of(fake_session)
    assert (he.pdf_path, he.plan) == (None, "find_online")


async def test_a_pdf_over_20_mb_cant_be_imported(client, fake_session):
    big = listed(ATTENTION_PDF, size=21 * 1024 * 1024)
    await summarise(client, "My Library.bib", [big], (FIXTURES / "zotero.bib").read_bytes())
    attention = entries_of(fake_session)[0]
    assert (attention.plan, attention.plan_reason) == (
        "cannot_import",
        "Its PDF is larger than 20 MB, the most a paper can be.",
    )


# --- Duplicates ----------------------------------------------------------------------------


async def test_papers_already_in_the_library_are_matched(client, fake_session):
    by_arxiv = make_document(fake_session, title="Attention (mine)", arxiv_id="1706.03762")
    by_file = make_document(fake_session, title="ResNet (mine)", content_sha256="resnet-sha")
    folder = [listed(ATTENTION_PDF), listed(HE_PDF, sha="resnet-sha")]

    body = (
        await summarise(client, "My Library.bib", folder, (FIXTURES / "zotero.bib").read_bytes())
    ).json()

    attention, he = entries_of(fake_session)[:2]
    assert (attention.plan, attention.document_id) == ("matches_library", by_arxiv.id)
    assert attention.plan_reason == "“Attention (mine)” is already in your library."
    assert (he.plan, he.document_id) == ("matches_library", by_file.id)
    # Nothing of theirs to upload.
    assert body["needed_files"] == []
    assert body["counts"]["matches_library"] == 2
    assert body["to_process"] == 1


async def test_the_same_paper_twice_in_one_export_is_one_paper(client, fake_session):
    export = (
        b"@article{a, title={AlphaFold}, doi={10.1038/s41586-021-03819-2}}\n"
        b"@article{b, title={AlphaFold again}, doi={https://doi.org/10.1038/S41586-021-03819-2}}\n"
        b"@article{c, title={Same file}, file={PDF:x.pdf:application/pdf}}\n"
        b"@article{d, title={Same file, renamed}, file={PDF:y.pdf:application/pdf}}\n"
    )
    await summarise(
        client, "dupes.bib", [listed("x.pdf", sha="same"), listed("y.pdf", sha="same")], export
    )

    first, second, file_one, file_two = entries_of(fake_session)
    assert (second.plan, second.matches_entry_id) == ("matches_entry", first.id)
    assert (file_two.plan, file_two.matches_entry_id) == ("matches_entry", file_one.id)
    assert first.plan == "find_online" and file_one.plan == "export_pdf"


# --- Categories ------------------------------------------------------------------------------


async def test_collections_become_categories_folded_to_two_levels(client, fake_session):
    # An existing "quantization" is reused, whatever its case.
    existing = Category(id=uuid.uuid4(), name="quantization")
    fake_session.add(existing)

    body = (await summarise(client, "zotero.rdf")).json()

    planned = {(c["name"], c["parent"]): (c["exists"], c["papers"]) for c in body["categories"]}
    assert planned[("quantization", None)] == (True, 2)
    assert planned[("Ternary", "quantization")] == (False, 1)
    assert planned[("Reading list", None)] == (False, 1)
    assert planned[("Tags", None)] == (False, 2)
    assert planned[("transformers", "Tags")] == (False, 1)
    assert planned[("protein folding", "Tags")] == (False, 1)
    assert body["folded"] == [
        {"path": ["Quantization", "Ternary", "2024"], "into": ["Quantization", "Ternary"]}
    ]
    assert body["has_folders"] is True
    # "An Item in No Collection" takes the chosen category.
    assert body["unfiled_entries"] == 1


async def test_an_export_without_folders_says_so(client):
    body = (await summarise(client, "mendeley.ris")).json()
    assert body["has_folders"] is False
    assert body["unfiled_entries"] == 1
    assert body["categories"] == []


# --- Refusals ------------------------------------------------------------------------------------


async def test_what_isnt_an_export_is_refused(client, fake_session):
    cases = [
        ("library.xml", b"<xml><records/></xml>", "unsupported_format"),
        ("broken.rdf", b'<rdf:RDF xmlns:rdf="x"><unclosed>', "unreadable"),
        ("empty.bib", b"% nothing here\n@comment{just a comment}\n", "no_entries"),
    ]
    for name, data, error in cases:
        response = await summarise(client, name, [], data)
        assert (response.status_code, response.json()["error"]) == (422, error), name
    assert stored(fake_session, LibraryImport) == []


async def test_size_and_entry_limits(client, fake_session, monkeypatch):
    from app.api import imports

    monkeypatch.setattr(imports, "MAX_ENTRIES", 2)
    response = await summarise(client, "zotero.bib")
    assert (response.status_code, response.json()["error"]) == (422, "too_many_entries")
    assert "6 entries" in response.json()["message"]

    monkeypatch.setattr(imports, "MAX_EXPORT_BYTES", 100)
    response = await summarise(client, "zotero.bib")
    assert (response.status_code, response.json()["error"]) == (422, "file_too_large")


async def test_a_broken_file_list_is_refused(client):
    response = await client.post(
        "/api/imports",
        files={"export": ("a.bib", b"@article{a, title={T}}", "text/plain")},
        data={"manifest": json.dumps([{"path": "x.pdf"}])},
    )
    assert (response.status_code, response.json()["error"]) == (422, "invalid_manifest")


async def test_files_with_the_same_name_are_told_apart_by_their_folders(client, fake_session):
    # Zotero names attachments after their item: two can share a name.
    export = (
        b"@article{a, title={First}, file={PDF:files/12/paper.pdf:application/pdf}}\n"
        b"@article{b, title={Second}, file={PDF:files/13/paper.pdf:application/pdf}}\n"
    )
    folder = [listed("Export/files/12/paper.pdf"), listed("Export/files/13/paper.pdf")]
    await summarise(client, "two.bib", folder, export)
    first, second = entries_of(fake_session)
    assert (first.pdf_path, second.pdf_path) == (
        "Export/files/12/paper.pdf",
        "Export/files/13/paper.pdf",
    )
