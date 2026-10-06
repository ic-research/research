"""Tests for splitting arXiv author names into family and given names
(specs/011-author-year-citations, T003)."""

import pytest

from app.ingestion.names import split_name
from app.models.schemas import Author


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("Ashish Vaswani", {"family": "Vaswani", "given": "Ashish"}),
        ("Aidan N. Gomez", {"family": "Gomez", "given": "Aidan N."}),
        ("A. Vaswani", {"family": "Vaswani", "given": "A."}),
        ("Jean-Pierre Bourguignon", {"family": "Bourguignon", "given": "Jean-Pierre"}),
        ("John Smith-Jones", {"family": "Smith-Jones", "given": "John"}),
        ("Paul Erdős", {"family": "Erdős", "given": "Paul"}),
        ("danah boyd", {"family": "boyd", "given": "danah"}),
        # Extra whitespace from the feed.
        ("  Noam\n  Shazeer ", {"family": "Shazeer", "given": "Noam"}),
    ],
)
def test_the_last_word_is_the_family_name(raw, expected):
    assert split_name(raw) == expected


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("Sam van Gool", {"family": "van Gool", "given": "Sam"}),
        (
            "Johannes Diderik van der Waals",
            {"family": "van der Waals", "given": "Johannes Diderik"},
        ),
        ("Ludwig von Mises", {"family": "von Mises", "given": "Ludwig"}),
        ("Juan de la Cruz", {"family": "de la Cruz", "given": "Juan"}),
        ("Leonardo da Vinci", {"family": "da Vinci", "given": "Leonardo"}),
        ("João dos Santos", {"family": "dos Santos", "given": "João"}),
        ("van Gool", {"family": "van Gool"}),  # no given names at all
        # Capitalized particles join too (misses found against CrossRef).
        ("Dick Van Dyke", {"family": "Van Dyke", "given": "Dick"}),
        ("M. Di Pierro", {"family": "Di Pierro", "given": "M."}),
        ("R. S. Van de Water", {"family": "Van de Water", "given": "R. S."}),
        ("Christopher De Sa", {"family": "De Sa", "given": "Christopher"}),
        # ...but not as the first word, which is then a given name.
        ("Van Jacobson", {"family": "Jacobson", "given": "Van"}),
        # Le, Do, Da, La, Das are family names of their own when capitalized.
        ("Minh Le Nguyen", {"family": "Nguyen", "given": "Minh Le"}),
        ("Quoc V. Le", {"family": "Le", "given": "Quoc V."}),
        ("Anh Do Tran", {"family": "Tran", "given": "Anh Do"}),
        ("Sanjoy Das Gupta", {"family": "Gupta", "given": "Sanjoy Das"}),
        # ...except right after another particle.
        ("Arvin De La Cruz", {"family": "De La Cruz", "given": "Arvin"}),
        ("Jean de La Fontaine", {"family": "de La Fontaine", "given": "Jean"}),
        # The Arabic article.
        ("S. El Asri", {"family": "El Asri", "given": "S."}),
        ("Mohammed al Hassan", {"family": "al Hassan", "given": "Mohammed"}),
        ("Al Gore", {"family": "Gore", "given": "Al"}),
    ],
)
def test_lower_case_particles_join_the_family_name(raw, expected):
    assert split_name(raw) == expected


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("Martin Luther King Jr.", {"family": "King", "given": "Martin Luther Jr."}),
        ("Martin Luther King, Jr.", {"family": "King", "given": "Martin Luther Jr."}),
        ("John Doe III", {"family": "Doe", "given": "John III"}),
        ("Robert Sr", {"family": "Robert", "given": "Sr"}),
    ],
)
def test_a_generational_suffix_stays_with_the_given_names(raw, expected):
    assert split_name(raw) == expected


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("Vaswani, Ashish", {"family": "Vaswani", "given": "Ashish"}),
        ("van Gool, Sam", {"family": "van Gool", "given": "Sam"}),
        ("Plato", {"family": "Plato"}),
        ("Plato,", {"family": "Plato"}),
    ],
)
def test_family_first_and_single_names(raw, expected):
    assert split_name(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        "ATLAS Collaboration",
        "The ATLAS Collaboration",
        "Belle II Collaboration",
        "LIGO Scientific Collaboration and Virgo Collaboration",
        "Planck Collaboration: P. A. R. Ade",
        "The HPQCD consortium",
        "Event Horizon Telescope Group",
        "BigScience Workshop Team",
        "The Human Genome Project",
    ],
)
def test_organizations_are_kept_whole(raw):
    assert split_name(raw) == {"name": raw}


def test_an_organization_word_inside_a_longer_word_doesnt_count():
    assert split_name("Teamus Groupman") == {"family": "Groupman", "given": "Teamus"}


@pytest.mark.parametrize("raw", ["", "   ", "\n"])
def test_a_blank_name_is_none(raw):
    assert split_name(raw) is None


@pytest.mark.parametrize(
    "raw",
    ["Aidan N. Gomez", "van Gool", "Plato", "Martin Luther King, Jr.", "ATLAS Collaboration"],
)
def test_every_result_is_a_valid_author(raw):
    assert Author(**split_name(raw)).model_dump(exclude_none=True) == split_name(raw)
