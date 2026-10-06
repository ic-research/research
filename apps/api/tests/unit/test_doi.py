"""Tests for DOI recognition and the arXiv-or-DOI decision
(specs/009-arxiv-doi-import, T005). Pure parsing — no network."""

import pytest

from app.ingestion.doi import parse_doi, split_doi
from app.ingestion.importer import ImportReference, parse_import_reference

ALPHAFOLD = "10.1038/s41586-021-03819-2"


@pytest.mark.parametrize(
    "pasted",
    [
        ALPHAFOLD,
        f"  {ALPHAFOLD}\n",
        f"doi:{ALPHAFOLD}",
        f"DOI: {ALPHAFOLD}",
        f"https://doi.org/{ALPHAFOLD}",
        f"http://doi.org/{ALPHAFOLD}",
        f"https://dx.doi.org/{ALPHAFOLD}",
        f"https://www.doi.org/{ALPHAFOLD}",
        f"doi.org/{ALPHAFOLD}",
        f"HTTPS://DOI.ORG/{ALPHAFOLD.upper()}",
        f"https://doi.org/{ALPHAFOLD}?utm_source=x",  # copied with tracking parameters
        f"https://doi.org/{ALPHAFOLD}#top",
    ],
)
def test_every_common_form_gives_the_same_lower_cased_doi(pasted):
    assert parse_doi(pasted) == ALPHAFOLD


@pytest.mark.parametrize(
    "pasted, expected",
    [
        # Copied out of a sentence or a reference list.
        (f"doi:{ALPHAFOLD}.", ALPHAFOLD),
        (f"{ALPHAFOLD},", ALPHAFOLD),
        (f"({ALPHAFOLD})", None),  # a leading bracket isn't part of a DOI
        (f"{ALPHAFOLD});", ALPHAFOLD),
        # Brackets that belong to the DOI stay.
        (
            "10.1002/(SICI)1097-4636(199706)35:4<521::AID-JBM12>3.0.CO;2-F",
            "10.1002/(sici)1097-4636(199706)35:4<521::aid-jbm12>3.0.co;2-f",
        ),
        ("10.1016/S0140-6736(20)30183-5", "10.1016/s0140-6736(20)30183-5"),
        ("10.1234/abc(1)", "10.1234/abc(1)"),  # ends in a bracket it opened
        ("10.1234/abc(1)).", "10.1234/abc(1)"),  # plus one copied from the sentence
        # Registrant codes with sub-parts, and slashes inside the suffix.
        ("10.1000.10/123456", "10.1000.10/123456"),
        ("10.1093/ajae/aaq063/abc", "10.1093/ajae/aaq063/abc"),
        # doi.org links percent-encode some characters.
        (
            "https://doi.org/10.1002/%28SICI%291097-4636%28199706%2935",
            "10.1002/(sici)1097-4636(199706)35",
        ),
    ],
)
def test_punctuation_and_encoding(pasted, expected):
    assert parse_doi(pasted) == expected


@pytest.mark.parametrize(
    "pasted",
    [
        "",
        "   ",
        "10.1038",  # no suffix
        "10.1038/",  # empty suffix
        "10.12/abc",  # registrant too short
        "11.1038/abc",  # not a DOI prefix
        "10.1038/abc def",  # whitespace inside
        "attention is all you need",
        # Publisher pages that don't carry the DOI anywhere in the link.
        "https://www.nature.com/articles/s41586-021-03819-2",
        "https://www.sciencedirect.com/science/article/pii/S0140673620301835",
        f"ftp://doi.org/{ALPHAFOLD}",
    ],
)
def test_look_alikes_are_not_dois(pasted):
    assert parse_doi(pasted) is None


# Publisher links that carry the DOI (a spec 009 follow-up). The link is only
# read for the DOI, never fetched, so which host it points at doesn't matter.


@pytest.mark.parametrize(
    "pasted, expected",
    [
        (f"https://onlinelibrary.wiley.com/doi/{ALPHAFOLD}", ALPHAFOLD),
        (f"https://onlinelibrary.wiley.com/doi/full/{ALPHAFOLD}", ALPHAFOLD),
        (f"https://onlinelibrary.wiley.com/doi/epdf/{ALPHAFOLD}", ALPHAFOLD),
        (f"https://pubs.acs.org/doi/abs/{ALPHAFOLD}?ref=pdf", ALPHAFOLD),
        (
            "https://journals.aps.org/prd/abstract/10.1103/PhysRevD.110.112003",
            "10.1103/physrevd.110.112003",
        ),
        (
            "https://www.frontiersin.org/articles/10.3389/fpsyg.2020.01234/full",
            "10.3389/fpsyg.2020.01234",
        ),
        (
            "https://link.springer.com/content/pdf/10.1007/s10994-021-05946-3.pdf",
            "10.1007/s10994-021-05946-3",
        ),
        (
            "https://www.tandfonline.com/doi/full/10.1080/01621459.2017.1285773#abstract",
            "10.1080/01621459.2017.1285773",
        ),
        # A DOI whose suffix really contains "/" keeps it.
        ("https://academic.oup.com/ajae/article/10.1093/ajae/aaq063", "10.1093/ajae/aaq063"),
        # bioRxiv/medRxiv links add the preprint version; the DOI has none.
        (
            "https://www.biorxiv.org/content/10.1101/2020.01.01.123456v2.full.pdf",
            "10.1101/2020.01.01.123456",
        ),
        # A supplement's DOI later in the path doesn't swallow the article's.
        (
            "https://www.frontiersin.org/articles/10.3389/fcvm.2023.1164285/supplementary-material/10.3389/fcvm.2023.1164285.s008",
            "10.3389/fcvm.2023.1164285",
        ),
        # In the query instead of the path.
        (
            "https://www.nomos-elibrary.de/index.php?doi=10.5771/9783748915072-31",
            "10.5771/9783748915072-31",
        ),
        (
            "http://baywood.metapress.com/openurl.asp?genre=article&id=doi:10.2190/39PH-0BAC-XXJF-R1JU",
            "10.2190/39ph-0bac-xxjf-r1ju",
        ),
        (
            "https://elibrary.ru/doi_resolution.asp?doi=10%2E36718%2F1819%2D4036%2D2021",
            "10.36718/1819-4036-2021",
        ),
        # Any host: only the DOI is used.
        (f"https://doi.org.evil.example/{ALPHAFOLD}", ALPHAFOLD),
        (f"https://user@doi.org.evil.example/{ALPHAFOLD}", ALPHAFOLD),
    ],
)
def test_a_publisher_link_gives_the_doi_in_it(pasted, expected):
    assert parse_doi(pasted) == expected


def test_a_publisher_link_is_a_doi_import_not_arxiv():
    reference = parse_import_reference(f"https://onlinelibrary.wiley.com/doi/full/{ALPHAFOLD}")
    assert reference == ImportReference(doi=ALPHAFOLD)


def test_split_doi_keeps_the_original_case():
    assert split_doi("doi:10.1103/PhysRevD.110.112003") == "10.1103/PhysRevD.110.112003"


# parse_import_reference: which path an import takes.


@pytest.mark.parametrize(
    "pasted, expected",
    [
        ("https://arxiv.org/abs/1706.03762", ImportReference(arxiv_id="1706.03762")),
        ("arXiv:1706.03762v5", ImportReference(arxiv_id="1706.03762v5")),
        ("1706.03762", ImportReference(arxiv_id="1706.03762")),
        (ALPHAFOLD, ImportReference(doi=ALPHAFOLD)),
        (f"https://doi.org/{ALPHAFOLD}", ImportReference(doi=ALPHAFOLD)),
        # arXiv's own DOIs are fetched from arXiv, keeping the DOI as well.
        (
            "10.48550/arXiv.1706.03762",
            ImportReference(arxiv_id="1706.03762", doi="10.48550/arxiv.1706.03762"),
        ),
        (
            "https://doi.org/10.48550/ARXIV.1706.03762",
            ImportReference(arxiv_id="1706.03762", doi="10.48550/arxiv.1706.03762"),
        ),
        # An old-style id loses its subject class, in the DOI as well: arXiv
        # issued 10.48550/arXiv.math/0309136 (the .GT form isn't registered).
        (
            "10.48550/arXiv.math.GT/0309136",
            ImportReference(arxiv_id="math/0309136", doi="10.48550/arxiv.math/0309136"),
        ),
        (
            "10.48550/arXiv.hep-th/9901001",
            ImportReference(arxiv_id="hep-th/9901001", doi="10.48550/arxiv.hep-th/9901001"),
        ),
        # A malformed arXiv part is still a well-formed DOI: the lookup
        # decides whether it exists.
        ("10.48550/arXiv.not-an-id", ImportReference(doi="10.48550/arxiv.not-an-id")),
    ],
)
def test_the_reference_decides_the_import_path(pasted, expected):
    assert parse_import_reference(pasted) == expected


@pytest.mark.parametrize(
    "pasted",
    ["", "https://example.com/paper.pdf", "attention is all you need", "10.1038"],
)
def test_unrecognized_input_has_no_import_path(pasted):
    assert parse_import_reference(pasted) is None
