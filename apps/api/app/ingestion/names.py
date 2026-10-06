"""Split an author's name, as arXiv gives it ("Aidan N. Gomez"), into the
family and given names a citation needs (specs/011-author-year-citations,
plan.md: "What the services return").

CrossRef already separates the two; arXiv gives one string per author.
The rules are a heuristic for the common Western order, and a wrong split
can be fixed by hand in the paper's details (User Story 3):

- the last word is the family name, joined by any particles before it
  ("Sam van Gool" -> "van Gool", "R. S. Van de Water" -> "Van de Water");
- a trailing generational suffix stays with the given names
  ("Martin Luther King Jr." -> King / "Martin Luther Jr.");
- "Family, Given" is taken as written;
- a name naming a collaboration, consortium, group, team or project is an
  organization, kept whole ("Belle II Collaboration").
"""

from __future__ import annotations

import re

_PARTICLES = {
    "van", "von", "de", "der", "den", "del", "della", "des",
    "di", "da", "das", "do", "dos", "du", "la", "le", "ten", "ter",
    "el", "al",
}  # fmt: skip
# Capitalized ("Di Pierro", "Van de Water", "El Asri") they join too,
# except these, which are also family names of their own (Vietnamese Le
# and Do, Indian Das): "Minh Le Nguyen" is Nguyen. They still join right
# after another particle: "De La Cruz". Checked against CrossRef's own
# split for 640 arXiv authors (tasks.md, T003).
_NOT_CAPITALIZED_PARTICLES = {"da", "das", "do", "la", "le"}
_SUFFIXES = {"jr", "jr.", "sr", "sr.", "ii", "iii", "iv"}
_ORGANIZATION_WORDS = {
    "collaboration", "collaborations", "consortium", "group", "team", "project",
}  # fmt: skip
_WORD = re.compile(r"[^\W\d_]+")


def _is_organization(name: str) -> bool:
    return any(word.casefold() in _ORGANIZATION_WORDS for word in _WORD.findall(name))


def _is_particle(word: str, *, first: bool) -> bool:
    if word in _PARTICLES:
        return True
    # A capitalized one only with a given name left before it: the first
    # word of "Van Jacobson" is a given name.
    folded = word.casefold()
    return (
        not first
        and word[:1].isupper()
        and folded in _PARTICLES
        and folded not in _NOT_CAPITALIZED_PARTICLES
    )


def _follows_a_particle(words: list[str], index: int) -> bool:
    """A capitalized Le/La/Da/... right after another particle ("De La Cruz")
    is part of the same family name."""
    word = words[index]
    return (
        index >= 2
        and word.casefold() in _NOT_CAPITALIZED_PARTICLES
        and word[:1].isupper()
        and _is_particle(words[index - 1], first=index == 1)
    )


def _person(family: str, given: str) -> dict[str, str]:
    return {"family": family, "given": given} if given else {"family": family}


def split_name(raw: str) -> dict[str, str] | None:
    """{"family": ..., "given": ...} for a person ({"family": ...} alone for a
    single name), {"name": ...} for an organization, or None if `raw` is
    blank. The result fits the Author schema."""
    name = " ".join((raw or "").split())
    if not name:
        return None
    if _is_organization(name):
        return {"name": name}

    if "," in name:
        family, _, given = (part.strip() for part in name.partition(","))
        # "King, Jr." is a suffix after a comma, not "Family, Given".
        if family and given.casefold() not in _SUFFIXES:
            return _person(family, given)
        name = f"{family} {given}".strip()

    words = name.split()
    suffix = []
    if len(words) > 1 and words[-1].casefold() in _SUFFIXES:
        suffix = [words.pop()]
    start = len(words) - 1
    while start > 0 and (
        _is_particle(words[start - 1], first=start == 1) or _follows_a_particle(words, start - 1)
    ):
        start -= 1
    family = " ".join(words[start:])
    given = " ".join(words[:start] + suffix)
    return _person(family, given)
