"""Reading reference managers' exports (specs/015-reference-manager-import,
T003, plan.md decision 1). The fixtures follow Zotero's and Mendeley's
documented output."""

from pathlib import Path

import pytest

from app.imports.parse import (
    UnsupportedFormat,
    _bib_files,
    note_text,
    parse_bibtex,
    parse_export,
    parse_ris,
)
from app.models.library_import import ImportFormat

FIXTURES = Path(__file__).resolve().parent.parent / "fixtures" / "imports"


def read(name: str):
    return parse_export(name, (FIXTURES / name).read_bytes())


def by_key(entries):
    return {entry.key: entry for entry in entries}


# --- Formats ------------------------------------------------------------------------


@pytest.mark.parametrize(
    "name, kind",
    [
        ("zotero.bib", ImportFormat.BIBTEX),
        ("zotero.ris", ImportFormat.RIS),
        ("zotero.rdf", ImportFormat.ZOTERO_RDF),
    ],
)
def test_the_format_follows_the_extension(name, kind):
    assert read(name).format == kind


def test_the_format_is_recognised_without_an_extension():
    assert parse_export("export", b"@article{a, title={T}}").format == ImportFormat.BIBTEX
    assert parse_export("export.txt", b"TY  - JOUR\nTI  - T\nER  - \n").format == ImportFormat.RIS
    assert parse_export("x", b'<rdf:RDF xmlns:rdf="r"></rdf:RDF>').format == ImportFormat.ZOTERO_RDF


def test_anything_else_is_refused():
    with pytest.raises(UnsupportedFormat):
        parse_export("library.xml", b"<xml><records/></xml>")
    with pytest.raises(UnsupportedFormat):
        parse_export("notes.txt", b"just some text")


# --- Zotero BibTeX ----------------------------------------------------------------------


def test_a_zotero_bibtex_entry_keeps_its_details_and_pdf():
    entries = by_key(read("zotero.bib").entries)
    attention = entries["vaswani_attention_2023"]

    assert attention.title == "Attention Is All You Need"  # braces gone
    assert attention.authors == [
        {"family": "Vaswani", "given": "Ashish"},
        {"family": "Shazeer", "given": "Noam"},
        {"family": "Parmar", "given": "Niki"},
    ]
    assert attention.year == 2023
    assert attention.doi == "10.48550/arxiv.1706.03762"
    assert attention.arxiv_id == "1706.03762"
    assert attention.abstract.startswith("The dominant sequence transduction models")
    # The PDF, not the snapshot beside it.
    assert attention.pdf_paths == ["files/12/Vaswani et al. - 2023 - Attention Is All You Need.pdf"]
    assert attention.tags == [
        "Computer Science - Computation and Language",
        "Computer Science - Machine Learning",
    ]
    # Zotero's "arXiv:1706.03762 [cs]" in note is bookkeeping, not the researcher's note.
    assert attention.notes == []
    assert attention.problem is None


def test_two_pdfs_are_both_read_in_order():
    he = by_key(read("zotero.bib").entries)["he_deep_2016"]
    assert he.pdf_paths == [
        "files/15/He et al. - 2016 - Deep Residual Learning for Image Recognition.pdf",
        "files/16/He et al. - 2016 - Supplementary Material.pdf",
    ]
    assert he.venue == "2016 IEEE Conference on Computer Vision and Pattern Recognition (CVPR)"
    assert he.doi == "10.1109/cvpr.2016.90"


def test_latex_accents_organisations_and_annotes():
    entries = by_key(read("zotero.bib").entries)
    assert entries["scholkopf_learning_2002"].authors[0] == {
        "family": "Schölkopf",
        "given": "Bernhard",
    }
    # A snapshot is no PDF.
    assert entries["scholkopf_learning_2002"].pdf_paths == []
    who = entries["world_health_organization_guidelines_2020"]
    assert who.authors == [{"name": "World Health Organization"}]
    assert who.title == "WHO Guidelines on Physical Activity & Sedentary Behaviour"
    assert who.notes == ["Cited in chapter 2."]


def test_non_standard_types_are_entries_and_a_broken_one_is_kept_as_unreadable():
    entries = read("zotero.bib").entries
    assert [e.key for e in entries] == [
        "vaswani_attention_2023",
        "he_deep_2016",
        "scholkopf_learning_2002",
        "world_health_organization_guidelines_2020",
        "karpathy_recipe_2019",
        "broken_entry_2021",
    ]
    recipe = by_key(entries)["karpathy_recipe_2019"]
    assert (recipe.title, recipe.year) == ("A Recipe for Training Neural Networks", 2019)
    assert by_key(entries)["broken_entry_2021"].problem == "This BibTeX entry couldn't be read."


def test_repeated_keys_are_two_entries():
    entries = parse_bibtex(
        "@article{same, title={One}}\n"
        "@article{same, title={Two}, author={Vaswani, Ashish and Shazeer, Noam}}\n"
    )
    assert [e.title for e in entries] == ["One", "Two"]
    # The second is read as fully as the first: two people, not one organisation.
    assert entries[1].authors == [
        {"family": "Vaswani", "given": "Ashish"},
        {"family": "Shazeer", "given": "Noam"},
    ]


def test_an_entry_without_a_title_says_so():
    [entry] = parse_bibtex("@article{untitled, year={2020}}")
    assert entry.problem == "This entry has no title."


# --- Mendeley ---------------------------------------------------------------------------


def test_mendeley_bibtex_has_identifiers_but_no_files():
    entries = by_key(read("mendeley.bib").entries)
    vaswani = entries["Vaswani2017"]
    # "First Last" names, as Mendeley writes them.
    assert vaswani.authors[0] == {"family": "Vaswani", "given": "Ashish"}
    assert (vaswani.arxiv_id, vaswani.venue) == (
        "1706.03762",
        "Advances in Neural Information Processing Systems",
    )
    assert vaswani.tags == ["attention", "transformers"]
    assert all(e.pdf_paths == [] for e in entries.values())
    assert entries["Jumper2021"].doi == "10.1038/s41586-021-03819-2"
    smith = entries["Smith2019"]
    assert (smith.doi, smith.arxiv_id, smith.problem) == (None, None, None)
    # Mendeley's own arXiv field, with no DOI or eprint beside it.
    assert entries["Ma2024"].arxiv_id == "2402.17764"


def test_mendeley_desktop_paths_and_groups():
    [he] = read("mendeley-desktop.bib").entries
    assert he.pdf_paths == [
        "Users/me/Documents/Mendeley Desktop/He, Zhang - 2016 - Deep Residual Learning.pdf"
    ]
    assert he.collections == [["Thesis"], ["Reading list"]]
    assert he.arxiv_id == "1512.03385"
    assert he.title == "Deep Residual Learning for Image Recognition"


@pytest.mark.parametrize(
    "field, paths",
    [
        ("Full Text PDF:files/12/x.pdf:application/pdf", ["files/12/x.pdf"]),
        (":Users/me/a.pdf:pdf", ["Users/me/a.pdf"]),
        ("files/3/plain.pdf", ["files/3/plain.pdf"]),
        (r"Full Text:C\:\\Users\\me\\paper.pdf:application/pdf", [r"C:\Users\me\paper.pdf"]),
        ("Snapshot:files/1/page.html:text/html", []),
        ("A:files/1/a.pdf:application/pdf;B:files/1/a.pdf:application/pdf", ["files/1/a.pdf"]),
    ],
)
def test_the_file_fields_forms(field, paths):
    assert _bib_files(field) == paths


def test_mendeley_ris():
    [entry] = read("mendeley.ris").entries
    assert entry.title == "Attention Is All You Need"
    assert entry.arxiv_id == "1706.03762"
    assert entry.pdf_paths == []


# --- RIS -----------------------------------------------------------------------------------


def test_zotero_ris_records():
    entries = read("zotero.ris").entries
    attention, chapter, alphafold = entries
    assert attention.pdf_paths == ["files/12/Vaswani et al. - 2017 - Attention Is All You Need.pdf"]
    # A wrapped line continues its value.
    assert attention.abstract == (
        "The dominant sequence transduction models are based on complex recurrent "
        "or convolutional neural networks."
    )
    assert attention.venue == "Advances in Neural Information Processing Systems"
    assert attention.year == 2017
    assert attention.arxiv_id == "1706.03762"
    assert attention.notes == []
    assert chapter.problem == "This record has no title."
    assert alphafold.doi == "10.1038/s41586-021-03819-2"


def test_latin1_ris_reads_as_its_text():
    [entry] = read("latin1.ris").entries
    assert entry.authors == [{"family": "Schrödinger", "given": "Erwin"}]
    assert entry.title == "Quantisierung als Eigenwertproblem"


def test_a_ris_record_without_an_end_is_still_read():
    entries = parse_ris("TY  - JOUR\nTI  - First\nTY  - JOUR\nTI  - Second\n")
    assert [e.problem for e in entries] == [
        "This RIS record has no end (ER).",
        "This RIS record has no end (ER).",
    ]
    assert entries[1].title == "Second"


def test_ris_notes_and_file_urls():
    [entry] = parse_ris(
        "TY  - JOUR\nTI  - T\nN1  - Read section 3 again.\nL1  - file:///Users/me/a.pdf\nER  - \n"
    )
    assert entry.notes == ["Read section 3 again."]
    assert entry.pdf_paths == ["/Users/me/a.pdf"]


# --- Zotero RDF -----------------------------------------------------------------------------


def test_zotero_rdf_items_collections_notes_and_tags():
    entries = by_key(read("zotero.rdf").entries)
    assert list(entries) == [
        "http://arxiv.org/abs/1706.03762",
        "#item_20",
        "#item_30",
    ]
    attention = entries["http://arxiv.org/abs/1706.03762"]
    assert attention.title == "Attention Is All You Need"
    assert attention.authors == [
        {"family": "Vaswani", "given": "Ashish"},
        {"family": "Shazeer", "given": "Noam"},
    ]
    assert (attention.year, attention.doi, attention.arxiv_id) == (
        2017,
        "10.48550/arxiv.1706.03762",
        "1706.03762",
    )
    # The PDF attachment, not the snapshot.
    assert attention.pdf_paths == ["files/12/Vaswani et al. - 2017 - Attention Is All You Need.pdf"]
    # Each collection as its full path; folding to two levels is the plan's job.
    assert attention.collections == [["Quantization", "Ternary", "2024"], ["Reading list"]]
    assert attention.notes == [
        "Check the warm-up schedule.\n\n- Compare with the ternary run\n- Label smoothing"
    ]
    assert attention.tags == ["transformers", "Computer Science - Machine Learning"]


def test_zotero_rdf_journals_by_reference_or_inline_and_organisations():
    entries = by_key(read("zotero.rdf").entries)
    assert entries["#item_20"].venue == "Nature"
    assert entries["#item_20"].doi == "10.1038/s41586-021-03819-2"
    assert entries["#item_20"].collections == [["Quantization"]]
    assert entries["#item_30"].venue == "Journal of Machine Learning Research"
    assert entries["#item_30"].authors == [{"name": "The Pile Team"}]
    assert entries["#item_30"].collections == []


def test_xml_entities_are_not_expanded():
    bomb = (
        b'<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "aaaaaaaaaa">'
        b'<!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]>'
        b'<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"'
        b' xmlns:z="http://www.zotero.org/namespaces/export#"'
        b' xmlns:dc="http://purl.org/dc/elements/1.1/">'
        b'<rdf:Description rdf:about="#i"><z:itemType>book</z:itemType>'
        b"<dc:title>&b;</dc:title></rdf:Description></rdf:RDF>"
    )
    [entry] = parse_export("bomb.rdf", bomb).entries
    assert "aaaaaaaaaa" not in (entry.title or "")


# --- Notes ---------------------------------------------------------------------------------


def test_html_notes_become_paragraphs():
    assert note_text("<p>One &amp; two.</p><p>Three<br>four</p>") == "One & two.\n\nThree four"
    assert note_text("<ul><li>a</li><li>b</li></ul><p>after</p>") == "- a\n- b\n\nafter"
    assert note_text("Plain\n\ntext") == "Plain\n\ntext"
    assert note_text("<p> </p>") is None


def test_bookkeeping_notes_are_dropped_but_real_ones_kept():
    [only_ids, mixed] = parse_bibtex(
        "@article{a, title={A}, note={arXiv:2401.00001 [cs.LG]\nCitation Key: a2024}}\n"
        "@article{b, title={B}, note={Publisher: ACM\nGreat related-work section.}}\n"
    )
    assert only_ids.notes == []
    assert only_ids.arxiv_id == "2401.00001"
    # Only the bookkeeping lines go.
    assert mixed.notes == ["Great related-work section."]


def test_an_arxiv_preprint_journal_is_no_venue():
    [entry] = parse_bibtex(
        "@article{a, title={A}, journal={arXiv preprint arXiv:2401.00001}, year={2024}}"
    )
    assert entry.venue is None
    assert entry.arxiv_id == "2401.00001"
