"""Planning an import before anything is added (specs/015-reference-manager-
import, plan.md decisions 2 to 4): each entry's PDF matched to the chosen
files, what will happen to it, and the categories it will be filed in.

Pure: the library's papers and categories come in as plain values.
"""

import re
from dataclasses import dataclass, field
from pathlib import PurePosixPath

from app.imports.parse import ParsedEntry
from app.models.library_import import EntryPlan

# The library's limits (specs/014): a paper's file, and a category's name.
MAX_PDF_BYTES = 20 * 1024 * 1024
MAX_CATEGORY_NAME = 100
TAGS_CATEGORY = "Tags"


@dataclass(frozen=True)
class ChosenFile:
    """A file beside the export, as the browser listed it."""

    path: str
    size: int
    sha256: str


@dataclass(frozen=True)
class LibraryPaper:
    id: object
    title: str
    doi: str | None
    arxiv_id: str | None
    content_sha256: str | None


@dataclass(frozen=True)
class LibraryCategory:
    id: object
    name: str
    parent_id: object | None


@dataclass
class EntryPlanned:
    entry: ParsedEntry
    plan: EntryPlan
    reason: str | None = None
    # The chosen file it will be imported from.
    pdf: ChosenFile | None = None
    # matches_library: the paper; matches_entry: the earlier entry's index.
    paper: LibraryPaper | None = None
    same_as: int | None = None
    # (category, subcategory or None), folded to two levels.
    filed_under: list[tuple[str, str | None]] = field(default_factory=list)


@dataclass
class PlannedCategory:
    name: str
    parent: str | None
    # An existing category's id, or None for one that will be made.
    existing_id: object | None
    papers: int = 0


@dataclass
class ImportPlanned:
    entries: list[EntryPlanned]
    categories: list[PlannedCategory]
    # Collections deeper than two levels, and where their papers will go.
    folded: list[tuple[list[str], tuple[str, str]]]
    # Whether the export has any folders at all.
    has_folders: bool


def _normal(path: str) -> str:
    text = path.replace("\\", "/").strip()
    while text.startswith("./"):
        text = text[2:]
    return text.lower()


class FileMatcher:
    """Finds an entry's PDF among the chosen files: by its path, relative to
    the folder or any folder within it (the browser names the chosen folder
    too), then by its file name where only one chosen file has that name."""

    def __init__(self, files: list[ChosenFile]):
        self.by_path = {_normal(f.path): f for f in files}
        self.by_name: dict[str, list[ChosenFile]] = {}
        for chosen in files:
            self.by_name.setdefault(PurePosixPath(_normal(chosen.path)).name, []).append(chosen)

    def find(self, written: str) -> ChosenFile | None:
        wanted = _normal(written)
        if not wanted:
            return None
        if wanted in self.by_path:
            return self.by_path[wanted]
        for path, chosen in self.by_path.items():
            if path.endswith("/" + wanted):
                return chosen
        # Absolute paths (Mendeley Desktop, linked files) only by a unique name.
        same_name = self.by_name.get(PurePosixPath(wanted).name, [])
        return same_name[0] if len(same_name) == 1 else None


def _supplementary(path: str) -> bool:
    return bool(re.search(r"supplement|supporting[ _-]?info|\bsupp\b", path, re.IGNORECASE))


def fold(path: list[str]) -> tuple[str, str | None]:
    """A collection path as (category, subcategory): deeper levels fold into
    the second (FR-006)."""
    names = [name[:MAX_CATEGORY_NAME].strip() for name in path if name and name.strip()]
    if not names:
        return ("", None)
    return (names[0], names[1] if len(names) > 1 else None)


def plan_import(
    entries: list[ParsedEntry],
    files: list[ChosenFile],
    papers: list[LibraryPaper],
    categories: list[LibraryCategory],
) -> ImportPlanned:
    matcher = FileMatcher(files)
    by_doi = {p.doi: p for p in papers if p.doi}
    by_arxiv = {p.arxiv_id: p for p in papers if p.arxiv_id}
    by_sha = {p.content_sha256: p for p in papers if p.content_sha256}
    seen: dict[tuple[str, str], int] = {}
    planned: list[EntryPlanned] = []

    for index, entry in enumerate(entries):
        if entry.problem:
            planned.append(EntryPlanned(entry, EntryPlan.CANNOT_IMPORT, entry.problem))
            continue

        found = [f for f in (matcher.find(p) for p in entry.pdf_paths) if f]
        main = [f for f in found if not _supplementary(f.path)]
        pdf = (main or found or [None])[0]
        keys = [
            *((("doi", entry.doi),) if entry.doi else ()),
            *((("arxiv", entry.arxiv_id),) if entry.arxiv_id else ()),
            *((("sha", pdf.sha256),) if pdf else ()),
        ]

        paper = (
            (entry.doi and by_doi.get(entry.doi))
            or (entry.arxiv_id and by_arxiv.get(entry.arxiv_id))
            or (pdf and by_sha.get(pdf.sha256))
            or None
        )
        earlier = next((seen[k] for k in keys if k in seen), None)
        for key in keys:
            seen.setdefault(key, index if earlier is None else earlier)

        item = EntryPlanned(entry, EntryPlan.EXPORT_PDF, pdf=pdf)
        identified = bool(entry.doi or entry.arxiv_id)
        if paper:
            item.plan, item.paper, item.pdf = EntryPlan.MATCHES_LIBRARY, paper, None
            item.reason = f"“{paper.title}” is already in your library."
        elif earlier is not None:
            item.plan, item.same_as, item.pdf = EntryPlan.MATCHES_ENTRY, earlier, None
            item.reason = "The same paper as an earlier entry in this export."
        elif pdf and pdf.size > MAX_PDF_BYTES:
            item.plan, item.pdf = EntryPlan.CANNOT_IMPORT, None
            item.reason = "Its PDF is larger than 20 MB, the most a paper can be."
        elif not pdf and identified:
            item.plan = EntryPlan.FIND_ONLINE
            item.reason = (
                "Its PDF isn't among the chosen files: a free copy will be looked for."
                if entry.pdf_paths
                else "No PDF in the export: a free copy will be looked for."
            )
        elif not pdf:
            item.plan = EntryPlan.CANNOT_IMPORT
            item.reason = (
                "Its PDF isn't among the chosen files, and there's no DOI or arXiv ID to find one."
                if entry.pdf_paths
                else "No PDF in the export, and no DOI or arXiv ID to find one."
            )
        planned.append(item)

    return plan_categories(planned, categories)


def plan_categories(planned: list[EntryPlanned], existing: list[LibraryCategory]) -> ImportPlanned:
    """The categories each entry will be filed in, reusing existing ones by
    name at the same level, ignoring case (spec 014's rule)."""
    top = {c.name.lower(): c for c in existing if c.parent_id is None}
    subs = {(c.parent_id, c.name.lower()): c for c in existing if c.parent_id is not None}
    made: dict[tuple[str, str | None], PlannedCategory] = {}
    folded: list[tuple[list[str], tuple[str, str]]] = []
    folded_seen: set[tuple[str, ...]] = set()

    def category(name: str, parent: str | None) -> PlannedCategory:
        key = (name.lower(), parent.lower() if parent else None)
        if key not in made:
            if parent is None:
                found = top.get(name.lower())
            else:
                parent_found = top.get(parent.lower())
                found = subs.get((parent_found.id, name.lower())) if parent_found else None
            made[key] = PlannedCategory(
                name=found.name if found else name,
                parent=parent_name(parent) if parent else None,
                existing_id=found.id if found else None,
            )
        return made[key]

    def parent_name(parent: str) -> str:
        return category(parent, None).name

    has_folders = False
    for item in planned:
        if item.plan is EntryPlan.CANNOT_IMPORT:
            continue
        targets: list[tuple[str, str | None]] = []
        for path in item.entry.collections:
            has_folders = True
            first, second = fold(path)
            if not first:
                continue
            if len(path) > 2 and tuple(path) not in folded_seen:
                folded_seen.add(tuple(path))
                folded.append((list(path), (first, second or "")))
            targets.append((first, second))
        for tag in item.entry.tags:
            targets.append((TAGS_CATEGORY, tag[:MAX_CATEGORY_NAME].strip()))
        filed = []
        for first, second in targets:
            parent = category(first, None)
            target = category(second, parent.name) if second else parent
            pair = (parent.name, target.name if second else None)
            if pair not in filed:
                filed.append(pair)
        item.filed_under = filed

    # Papers counted once per category, a subcategory's in its parent too.
    for planned_category in made.values():
        planned_category.papers = 0
    for item in planned:
        counted: set[tuple[str, str | None]] = set()
        for parent_name_, sub in item.filed_under:
            for key in (
                (parent_name_.lower(), None),
                *(((sub.lower(), parent_name_.lower()),) if sub else ()),
            ):
                if key not in counted:
                    counted.add(key)
                    made[key].papers += 1

    ordered = sorted(
        made.values(),
        key=lambda c: ((c.parent or c.name).lower(), c.parent is not None, c.name.lower()),
    )
    return ImportPlanned(planned, ordered, folded, has_folders)
