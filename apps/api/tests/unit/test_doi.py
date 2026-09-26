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
        f"https://www.nature.com/articles/{ALPHAFOLD}",  # a publisher page, not doi.org
        f"https://onlinelibrary.wiley.com/doi/{ALPHAFOLD}",
        f"https://doi.org.evil.example/{ALPHAFOLD}",  # look-alike host
        f"ftp://doi.org/{ALPHAFOLD}",
        f"https://user@doi.org.evil.example/{ALPHAFOLD}",
    ],
)
def test_look_alikes_are_not_dois(pasted):
    assert parse_doi(pasted) is None


def test_split_doi_keeps_the_original_case():
    assert split_doi("doi:10.48550/arXiv.math.GT/0309136") == "10.48550/arXiv.math.GT/0309136"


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
        # An old-style id keeps its case even though the DOI is lower-cased.
        (
            "10.48550/arXiv.math.GT/0309136",
            ImportReference(arxiv_id="math.GT/0309136", doi="10.48550/arxiv.math.gt/0309136"),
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
