"""How an article's citations read, in either style
(specs/011-author-year-citations, plan.md decision 4).

The only place citations are formatted: the article API sends what this
returns, the editor joins `(name, p. N)` from `names`, and the References
panel and exports show `entries`. So the three can't disagree, and the
article's stored HTML (`[N]` markers) never changes with the style.

A subset of APA 7: in-text names with "&" / "et al.", letters for papers
whose citations would read the same, and reference entries without
journal names (only title, authors and year are stored).
"""

from __future__ import annotations

import unicodedata
from dataclasses import dataclass
from typing import Literal, TypedDict

CitationStyle = Literal["numbered", "author_year"]

ARXIV_DOI_PREFIX = "10.48550/arxiv."
# APA 7 lists up to 20 authors; for 21 or more, the first 19, "…", the last.
MAX_LISTED_AUTHORS = 20
# A paper with no authors is cited by the first words of its title, as
# in the spec's example: ("Attention Is All…," n.d., p. 3).
TITLE_WORDS = 3
_SUFFIXES = {"jr", "jr.", "sr", "sr.", "ii", "iii", "iv"}


@dataclass(frozen=True)
class Paper:
    """What formatting needs to know about one of the project's papers."""

    id: str
    title: str
    authors: list[dict[str, str]] | None = None
    year: int | None = None
    arxiv_id: str | None = None
    doi: str | None = None

    @property
    def missing_details(self) -> bool:
        return not self.authors or self.year is None


class EntryLink(TypedDict):
    label: str
    url: str


class Entry(TypedDict):
    """One line of the References list. Its text is `entry_text(entry)`."""

    key: str
    label: str | None  # "[1]" in numbered style
    text: str
    link: EntryLink | None
    page: int | None  # numbered style: the cited page
    document_id: str
    missing_details: bool
    removed: bool


class CitationDisplay(TypedDict):
    names: dict[str, str]
    entries: list[Entry]


REMOVED_TEXT = "Source removed from this project."


def citation_display(
    style: CitationStyle, references: list[dict], papers: list[Paper]
) -> CitationDisplay:
    """`names`: every project paper's in-text name ("Vaswani et al., 2017"),
    for the editor to build "(name, p. N)" from. `entries`: the References
    list for `style`, in order."""
    by_id = {paper.id: paper for paper in papers}
    cited_ids = list(dict.fromkeys(str(r["document_id"]) for r in references))
    cited = [by_id[i] for i in cited_ids if i in by_id]
    letters = _letters(cited)
    names = {paper.id: _in_text_name(paper, letters.get(paper.id, "")) for paper in papers}

    if style == "author_year":
        entries = [_paper_entry(paper, letters.get(paper.id, "")) for paper in _ordered(cited)]
        entries += [_removed_entry(i) for i in cited_ids if i not in by_id]
    else:
        entries = []
        for reference in sorted(references, key=lambda r: r["number"]):
            document_id = str(reference["document_id"])
            paper = by_id.get(document_id)
            entry = _paper_entry(paper) if paper else _removed_entry(document_id)
            entry.update(
                key=f"{reference['number']}",
                label=f"[{reference['number']}]",
                page=reference["page"],
            )
            entries.append(entry)
    return {"names": names, "entries": entries}


def citation_label(
    style: CitationStyle, names: dict[str, str], number: int, document_id: str, page: int
) -> str:
    """How one citation reads in the text: "[1]", or "(Vaswani et al., 2017,
    p. 3)", or "(source removed, p. 3)" for a paper no longer in the project.
    The editor joins the same pieces from `names` (T010)."""
    if style == "numbered":
        return f"[{number}]"
    name = names.get(document_id)
    return f"({name}, p. {page})" if name else f"(source removed, p. {page})"


def entry_text(entry: Entry) -> str:
    """The entry as one line of plain text, for exports."""
    parts = [entry["label"], entry["text"]]
    if entry["link"]:
        parts.append(entry["link"]["label"])
    if entry["page"] is not None:
        parts.append(f"(p. {entry['page']})")
    return " ".join(part for part in parts if part)


# --- In-text names ------------------------------------------------------------


def _surname(author: dict[str, str]) -> str:
    return author.get("name") or author.get("family") or ""


def _author_part(paper: Paper) -> str | None:
    """ "Vaswani et al.", or None when there are no authors to cite by."""
    surnames = [s for s in (_surname(a) for a in paper.authors or []) if s]
    if not surnames:
        return None
    if len(surnames) == 1:
        return surnames[0]
    if len(surnames) == 2:
        return f"{surnames[0]} & {surnames[1]}"
    return f"{surnames[0]} et al."


def _short_title(paper: Paper) -> str:
    words = (paper.title or "Untitled").split()
    if len(words) <= TITLE_WORDS:
        return " ".join(words)
    return " ".join(words[:TITLE_WORDS]).rstrip(",:;.") + "…"


def _year_text(paper: Paper, letter: str = "") -> str:
    if paper.year is None:
        return f"n.d.-{letter}" if letter else "n.d."
    return f"{paper.year}{letter}"


def _base_name(paper: Paper) -> str:
    """The in-text name before any letter: what two papers would share."""
    return _in_text_name(paper, "")


def _in_text_name(paper: Paper, letter: str) -> str:
    authors = _author_part(paper)
    year = _year_text(paper, letter)
    if authors is None:
        # APA: a work with no author is cited by its title, in quotes.
        return f'"{_short_title(paper)}," {year}'
    return f"{authors}, {year}"


def _letters(cited: list[Paper]) -> dict[str, str]:
    """a, b, … for cited papers whose citations would otherwise read the
    same, assigned in References order."""
    groups: dict[str, list[Paper]] = {}
    for paper in _ordered(cited):
        groups.setdefault(_base_name(paper), []).append(paper)
    letters = {}
    for papers in groups.values():
        if len(papers) > 1:
            for index, paper in enumerate(papers):
                letters[paper.id] = _letter(index)
    return letters


def _letter(index: int) -> str:
    # a … z, then aa, ab, … (a project with 27 same-name papers is unlikely).
    letters = ""
    index += 1
    while index:
        index, remainder = divmod(index - 1, 26)
        letters = chr(ord("a") + remainder) + letters
    return letters


# --- Ordering -----------------------------------------------------------------


def _fold(text: str) -> str:
    """Case- and accent-insensitive: "Ömer" sorts with "Omer"."""
    decomposed = unicodedata.normalize("NFKD", text)
    return "".join(c for c in decomposed if not unicodedata.combining(c)).casefold()


def _sort_key(paper: Paper) -> tuple:
    first = (paper.authors or [None])[0]
    lead = _surname(first) if first else paper.title
    # APA puts undated works before dated ones by the same author.
    year = (0, 0) if paper.year is None else (1, paper.year)
    return (_fold(lead or ""), year, _fold(paper.title or ""), paper.id)


def _ordered(papers: list[Paper]) -> list[Paper]:
    return sorted(papers, key=_sort_key)


# --- Reference entries --------------------------------------------------------


def _initials(given: str) -> tuple[str, str]:
    """("A. N.", "") for "Aidan N.", ("J.-P.", "") for "Jean-Pierre", and
    ("M. L.", "Jr.") for "Martin Luther Jr."."""
    words = given.split()
    suffix = ""
    if words and words[-1].casefold() in _SUFFIXES:
        suffix = words.pop()
    initials = []
    for word in words:
        parts = [p for p in word.split("-") if p]
        letters = [next((c for c in part if c.isalpha()), "") for part in parts]
        initials.append("-".join(f"{c.upper()}." for c in letters if c))
    return " ".join(i for i in initials if i), suffix


def _reference_author(author: dict[str, str]) -> str:
    if author.get("name"):
        return author["name"]
    family = author.get("family") or ""
    initials, suffix = _initials(author.get("given") or "")
    text = f"{family}, {initials}" if initials else family
    return f"{text}, {suffix}" if suffix else text


def _author_list(authors: list[dict[str, str]]) -> str:
    names = [_reference_author(a) for a in authors]
    if len(names) == 1:
        text = names[0]
    elif len(names) <= MAX_LISTED_AUTHORS:
        text = ", ".join(names[:-1]) + ", & " + names[-1]
    else:
        text = ", ".join(names[: MAX_LISTED_AUTHORS - 1]) + ", … " + names[-1]
    return text if text.endswith(".") else text + "."


def _sentence(text: str) -> str:
    text = text.strip()
    return text if text.endswith((".", "?", "!")) else text + "."


def _link(paper: Paper) -> EntryLink | None:
    if paper.doi and not paper.doi.startswith(ARXIV_DOI_PREFIX):
        url = f"https://doi.org/{paper.doi}"
        return {"label": url, "url": url}
    if paper.arxiv_id:
        return {
            "label": f"arXiv:{paper.arxiv_id}",
            "url": f"https://arxiv.org/abs/{paper.arxiv_id}",
        }
    return None


def _paper_entry(paper: Paper, letter: str = "") -> Entry:
    title = _sentence(paper.title or "Untitled")
    year = _year_text(paper, letter)
    if paper.authors:
        text = f"{_author_list(paper.authors)} ({year}). {title}"
    else:
        # APA: with no author, the title moves to the author's place.
        text = f"{title} ({year})."
    return {
        "key": paper.id,
        "label": None,
        "text": text,
        "link": _link(paper),
        "page": None,
        "document_id": paper.id,
        "missing_details": paper.missing_details,
        "removed": False,
    }


def _removed_entry(document_id: str) -> Entry:
    return {
        "key": document_id,
        "label": None,
        "text": REMOVED_TEXT,
        "link": None,
        "page": None,
        "document_id": document_id,
        "missing_details": False,
        "removed": True,
    }


# --- Adjacent citations (specs/012-merged-citations) ---------------------------


class GroupMarker(TypedDict):
    number: int
    document_id: str
    page: int


class Segment(TypedDict):
    """What one marker of a run displays. `target` is the citation that text
    stands for, which a click opens; None when the marker shows nothing (a
    duplicate, or a number inside a range)."""

    text: str
    target: GroupMarker | None


REMOVED_NAME = "source removed"
# Three or more consecutive numbers read as a range: [1–3].
MIN_RANGE = 3


def group_citations(
    markers: list[GroupMarker],
    style: CitationStyle,
    names: dict[str, str],
    order: dict[str, int],
) -> list[Segment]:
    """How a run of adjacent citation markers reads, one segment per marker
    in document order: the k-th marker shows the k-th citation of the group
    as sorted, so the text at each spot is a citation its click opens
    (FR-005). `names` are the in-text names (`citation_display`); `order`
    ranks papers as References does. The TypeScript twin in
    apps/web/lib/citationGroups.ts must pass the same golden cases
    (tests/fixtures/citation_groups.json)."""
    if style == "numbered":
        items = _numbered_items(markers)
        opening, closing = "[", "]"
    else:
        items = _author_year_items(markers, names, order)
        opening, closing = "(", ")"
    segments: list[Segment] = []
    for index, (connector, text, target) in enumerate(items):
        segments.append(
            {
                "text": (opening if index == 0 else connector)
                + text
                + (closing if index == len(items) - 1 else ""),
                "target": target,
            }
        )
    segments += [{"text": "", "target": None} for _ in range(len(markers) - len(items))]
    return segments


def _paper_key(document_id: str, names: dict[str, str], order: dict[str, int]) -> tuple:
    """References order; a paper not there yet after those that are, by name;
    a removed one last."""
    if document_id not in names:
        return (2, "", document_id)
    if document_id in order:
        return (0, order[document_id], document_id)
    return (1, _fold(names[document_id]), document_id)


def _author_year_items(
    markers: list[GroupMarker], names: dict[str, str], order: dict[str, int]
) -> list[tuple[str, str, GroupMarker]]:
    unique: dict[tuple[str, int], GroupMarker] = {}
    for marker in markers:
        unique.setdefault((str(marker["document_id"]), marker["page"]), marker)
    cited = sorted(
        unique.values(),
        key=lambda m: (_paper_key(str(m["document_id"]), names, order), m["page"]),
    )
    pages_of: dict[str, int] = {}
    for marker in cited:
        pages_of[str(marker["document_id"])] = pages_of.get(str(marker["document_id"]), 0) + 1

    items: list[tuple[str, str, GroupMarker]] = []
    previous: str | None = None
    for marker in cited:
        document_id = str(marker["document_id"])
        if document_id == previous:
            items.append((", ", str(marker["page"]), marker))
        else:
            name = names.get(document_id, REMOVED_NAME)
            pages = "pp." if pages_of[document_id] > 1 else "p."
            items.append(("; ", f"{name}, {pages} {marker['page']}", marker))
        previous = document_id
    return items


def _numbered_items(markers: list[GroupMarker]) -> list[tuple[str, str, GroupMarker]]:
    first_by_number: dict[int, GroupMarker] = {}
    for marker in markers:
        first_by_number.setdefault(marker["number"], marker)
    numbers = sorted(first_by_number)

    runs: list[list[int]] = []
    for number in numbers:
        if runs and number == runs[-1][-1] + 1:
            runs[-1].append(number)
        else:
            runs.append([number])

    items: list[tuple[str, str, GroupMarker]] = []
    for run in runs:
        shown = [run[0], run[-1]] if len(run) >= MIN_RANGE else run
        for position, number in enumerate(shown):
            connector = "–" if position > 0 and len(run) >= MIN_RANGE else ", "
            items.append((connector, str(number), first_by_number[number]))
    return items
