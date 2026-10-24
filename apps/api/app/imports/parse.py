"""Reading reference managers' exports (specs/015-reference-manager-import,
plan.md decision 1): BibTeX, RIS and Zotero RDF, each into ParsedEntry.

Nothing here touches the library or the network. A record that can't be
read becomes an entry with `problem` set, and the rest of the file is read.
"""

import html
import re
from dataclasses import dataclass, field
from html.parser import HTMLParser

import bibtexparser
from bibtexparser import model as bib
from lxml import etree
from pylatexenc.latex2text import LatexNodes2Text

from app.ingestion.arxiv import parse_arxiv_id, unversioned
from app.ingestion.doi import split_doi
from app.models.library_import import ImportFormat


class UnsupportedFormat(ValueError):
    """Not a BibTeX, RIS or Zotero RDF export."""


class UnreadableExport(UnsupportedFormat):
    """The right format, but the file itself can't be read."""


@dataclass
class ParsedEntry:
    key: str | None = None
    title: str | None = None
    # {"family", "given"} for a person, {"name"} for an organisation.
    authors: list[dict[str, str]] = field(default_factory=list)
    year: int | None = None
    venue: str | None = None
    abstract: str | None = None
    doi: str | None = None
    arxiv_id: str | None = None
    url: str | None = None
    # PDF paths as written in the export (relative or absolute), PDFs only.
    pdf_paths: list[str] = field(default_factory=list)
    # Each collection the entry is in, as its path of names from the top.
    collections: list[list[str]] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    tags: list[str] = field(default_factory=list)
    # Why the record couldn't be read; the entry is then not imported.
    problem: str | None = None


@dataclass
class ParsedExport:
    format: ImportFormat
    entries: list[ParsedEntry]


def parse_export(name: str, data: bytes) -> ParsedExport:
    """Reads an export, choosing the format by its extension, then its content."""
    text = _decode(data)
    kind = _format_of(name, text)
    if kind is ImportFormat.BIBTEX:
        return ParsedExport(kind, parse_bibtex(text))
    if kind is ImportFormat.RIS:
        return ParsedExport(kind, parse_ris(text))
    return ParsedExport(kind, parse_zotero_rdf(data))


def _decode(data: bytes) -> str:
    # UTF-8 (with or without a BOM), else Latin-1, which never fails.
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("latin-1")


def _format_of(name: str, text: str) -> ImportFormat:
    suffix = name.lower().rsplit(".", 1)[-1] if "." in name else ""
    head = text.lstrip()[:2000]
    if suffix == "bib" or re.match(r"(%[^\n]*\n\s*)*@\w+\s*[{(]", head):
        return ImportFormat.BIBTEX
    if suffix == "ris" or re.match(r"TY\s+-", head):
        return ImportFormat.RIS
    if suffix == "rdf" or "<rdf:RDF" in head:
        return ImportFormat.ZOTERO_RDF
    raise UnsupportedFormat(
        "This isn't a BibTeX, RIS or Zotero RDF export. "
        "Export your library in one of those formats."
    )


# --- Shared cleaning -------------------------------------------------------------


def _collapse(text: str | None) -> str | None:
    value = " ".join((text or "").split())
    return value or None


def _year(text: str | None) -> int | None:
    match = re.search(r"\b(1[5-9]\d\d|20\d\d|21\d\d)\b", text or "")
    return int(match.group(1)) if match else None


def _doi(text: str | None) -> str | None:
    # Zotero RDF writes "DOI 10.1038/...".
    found = split_doi(re.sub(r"^\s*doi:?\s+", "", text or "", flags=re.IGNORECASE))
    return found.lower() if found else None


def _arxiv(*candidates: str | None) -> str | None:
    """An arXiv ID from an eprint, a URL, an arXiv DOI or a note's "arXiv:..."."""
    for raw in candidates:
        text = (raw or "").strip()
        if not text:
            continue
        found = parse_arxiv_id(text)
        if not found:
            # "arXiv:1706.03762 [cs]", "arXiv preprint arXiv:1706.03762", an arXiv DOI.
            match = re.search(
                r"(?:arxiv[:.\s]*|10\.48550/arxiv\.)(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[A-Z]{2})?/\d{7})",
                text,
                re.IGNORECASE,
            )
            found = parse_arxiv_id(match.group(1)) if match else None
        if found:
            return unversioned(found)
    return None


def _venue(text: str | None) -> str | None:
    venue = _collapse(text)
    # "arXiv preprint arXiv:1706.03762" names no venue: lookups can find one.
    if venue and re.match(r"arxiv\b", venue, re.IGNORECASE):
        return None
    return venue


def _is_pdf(path: str, mime: str | None = None) -> bool:
    return (mime or "").lower() == "application/pdf" or path.lower().endswith(".pdf")


def _tags(text: str | None, separators: str = ",;") -> list[str]:
    parts = re.split(f"[{re.escape(separators)}]", text or "")
    return _unique(part for part in (_collapse(p) for p in parts) if part)


def _unique(items) -> list:
    seen, out = set(), []
    for item in items:
        marker = item.lower() if isinstance(item, str) else repr(item)
        if marker not in seen:
            seen.add(marker)
            out.append(item)
    return out


class _HTMLText(HTMLParser):
    """Notes as plain paragraphs: blocks and line breaks become new lines."""

    BLOCKS = {"p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "tr", "pre"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []

    def handle_starttag(self, tag, attrs):
        if tag == "br":
            self.parts.append("\n")
        elif tag in self.BLOCKS:
            self.parts.append("\n\n")
        if tag == "li":
            self.parts.append("- ")

    def handle_endtag(self, tag):
        if tag in self.BLOCKS:
            self.parts.append("\n\n")

    def handle_data(self, data):
        self.parts.append(data)


# Lines reference managers keep in a note field that aren't the researcher's
# words: Zotero's Extra ("arXiv:1706.03762 [cs]", "Citation Key: ..."),
# PubMed IDs, publisher lines.
_BOOKKEEPING = re.compile(
    r"^(arxiv:\s*\S+(\s*\[[^\]]*\])?|(citation key|tex\.\w+|publisher|pmid|pmcid|isbn|issn"
    r"|original-date|type|number|status)\s*:.*)$",
    re.IGNORECASE,
)


def _researcher_note(raw: str | None) -> str | None:
    """A note field's own words, without its bookkeeping lines."""
    kept = [line for line in (raw or "").splitlines() if not _BOOKKEEPING.match(line.strip())]
    return note_text("\n".join(kept))


def note_text(raw: str | None) -> str | None:
    """A note, HTML or plain, as plain text with its paragraphs kept."""
    text = raw or ""
    if re.search(r"<[a-zA-Z][^>]*>", text):
        reader = _HTMLText()
        reader.feed(text)
        text = "".join(reader.parts)
    else:
        text = html.unescape(text)
    paragraphs = [" ".join(p.split()) for p in re.split(r"\n\s*\n", text)]
    out = ""
    for paragraph in (p for p in paragraphs if p):
        # Consecutive list items stay one list, a line each.
        joiner = (
            "\n" if paragraph.startswith("- ") and out.split("\n")[-1].startswith("- ") else "\n\n"
        )
        out = f"{out}{joiner}{paragraph}" if out else paragraph
    return out or None


# --- BibTeX ------------------------------------------------------------------------

_BIB_ENTRY = re.compile(r"^\s*@(\w+)\s*[{(]\s*([^,\s]+)\s*,", re.MULTILINE)
_BIB_NOT_ENTRIES = {"comment", "string", "preamble"}


def _split_top_level(text: str, separator: str) -> list[str]:
    """Splits on a separator outside braces: authors on " and ", files on ";"."""
    parts, depth, current, i = [], 0, [], 0
    while i < len(text):
        char = text[i]
        if char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
        if depth == 0 and text.startswith(separator, i):
            parts.append("".join(current))
            current = []
            i += len(separator)
            continue
        current.append(char)
        i += 1
    parts.append("".join(current))
    return [part.strip() for part in parts if part.strip()]


_LATEX = LatexNodes2Text()


def _unbrace(text: str) -> str:
    # Decoding is slow; only text with a LaTeX command needs it.
    if "\\" in text:
        text = _LATEX.latex_to_text(text)
    return text.replace("{", "").replace("}", "")


def _wrapped(text: str) -> bool:
    """Whether the whole text is one pair of braces: {World Health Organization}."""
    if not (text.startswith("{") and text.endswith("}")):
        return False
    depth = 0
    for index, char in enumerate(text):
        depth += 1 if char == "{" else -1 if char == "}" else 0
        if depth == 0:
            return index == len(text) - 1
    return False


def _bib_person(raw: str) -> dict[str, str] | None:
    name = raw.strip()
    if not name:
        return None
    # A name kept whole in braces is an organisation's.
    if _wrapped(name):
        return {"name": _collapse(_unbrace(name)) or ""}
    pieces = _split_top_level(name, ",")
    if len(pieces) >= 2:
        family = _collapse(_unbrace(pieces[0]))
        given = _collapse(_unbrace(" ".join(pieces[-1:] if len(pieces) == 2 else pieces[2:])))
        return {"family": family, "given": given} if given else {"family": family}
    words = _split_top_level(name, " ")
    if len(words) == 1:
        return {"family": _collapse(_unbrace(words[0])) or ""}
    return {
        "family": _collapse(_unbrace(words[-1])),
        "given": _collapse(_unbrace(" ".join(words[:-1]))),
    }


def _bib_files(raw: str | None) -> list[str]:
    """Zotero's "Full Text PDF:files/12/x.pdf:application/pdf", Mendeley
    Desktop's ":Users/x/a.pdf:pdf", or a plain path; several split by ";"."""
    paths = []
    for item in _split_top_level(raw or "", ";"):
        # Colons inside a path are escaped as "\:" (C\:\\Users\\...).
        fields = [f.replace("\0", ":") for f in item.replace("\\:", "\0").split(":")]
        if len(fields) >= 3:
            path, mime = fields[1], fields[2]
        else:
            path, mime = item.replace("\\:", ":"), None
        path = path.replace("\\\\", "\\").strip()
        if path and (_is_pdf(path, mime) or (mime or "").lower() == "pdf"):
            paths.append(path)
    return _unique(paths)


def parse_bibtex(text: str) -> list[ParsedEntry]:
    """Every entry in file order. A repeated key is a second entry; one that
    doesn't parse is kept, as unreadable, and the rest of the file is read."""
    library = bibtexparser.parse_string(text)
    entries: list[ParsedEntry] = []
    for block in library.blocks:
        if isinstance(block, bib.DuplicateBlockKeyBlock):
            # Parsed, but not through the middleware: still in its braces or quotes.
            duplicate = block.ignore_error_block
            entries.append(_bib_entry(duplicate.key, _fields(duplicate, enclosed=True)))
        elif isinstance(block, bib.ParsingFailedBlock):
            match = _BIB_ENTRY.match(block.raw or "")
            if match and match.group(1).lower() not in _BIB_NOT_ENTRIES:
                entries.append(
                    ParsedEntry(key=match.group(2), problem="This BibTeX entry couldn't be read.")
                )
        elif isinstance(block, bib.Entry):
            entries.append(_bib_entry(block.key, _fields(block)))
    return entries


def _fields(entry, enclosed: bool = False) -> dict[str, str]:
    """Field values by lower-cased name: Mendeley writes arxivId, others arxivid."""
    fields = {}
    for name, item in entry.fields_dict.items():
        value = str(item.value)
        if enclosed and len(value) >= 2 and (_wrapped(value) or value[0] == value[-1] == '"'):
            value = value[1:-1]
        fields[name.lower()] = value
    return fields


def _bib_entry(key: str, raw: dict) -> ParsedEntry:
    def get(*names: str) -> str | None:
        for name in names:
            value = raw.get(name) or raw.get(name.lower())
            if value:
                return _collapse(_unbrace(value))
        return None

    authors = [
        person
        for person in (_bib_person(p) for p in _split_top_level(raw.get("author", ""), " and "))
        if person
    ]
    archive = (get("archiveprefix", "eprinttype") or "").lower()
    eprint = get("eprint") if archive in ("arxiv", "") else None
    collections = [[name] for name in _tags(get("mendeley-groups", "groups"))]
    entry = ParsedEntry(
        key=key,
        title=get("title"),
        authors=authors,
        year=_year(get("year", "date")),
        venue=_venue(get("journal", "journaltitle", "booktitle")),
        abstract=get("abstract"),
        doi=_doi(get("doi")),
        arxiv_id=_arxiv(
            # Mendeley writes arxivId; Zotero and biblatex eprint with archivePrefix.
            get("arxivid"),
            eprint
            if archive == "arxiv" or (eprint and re.match(r"\d{4}\.\d{4,5}", eprint))
            else None,
            get("url"),
            get("doi"),
            get("journal"),
            get("note"),
        ),
        url=get("url"),
        pdf_paths=_bib_files(raw.get("file")),
        collections=collections,
        notes=[
            n
            for n in (_researcher_note(_unbrace(raw.get(f) or "")) for f in ("note", "annote"))
            if n
        ],
        tags=_tags(get("keywords")),
    )
    if not entry.title:
        entry.problem = "This entry has no title."
    return entry


# --- RIS -----------------------------------------------------------------------------

_RIS_LINE = re.compile(r"^([A-Z][A-Z0-9])  ?-(?: (.*))?$")


def parse_ris(text: str) -> list[ParsedEntry]:
    entries: list[ParsedEntry] = []
    record: list[tuple[str, str]] | None = None
    for line in text.splitlines():
        match = _RIS_LINE.match(line.rstrip())
        if not match:
            # A wrapped value continues the previous tag.
            if record and line.strip():
                tag, value = record[-1]
                record[-1] = (tag, f"{value} {line.strip()}")
            continue
        tag, value = match.group(1), (match.group(2) or "").strip()
        if tag == "TY":
            if record is not None:
                entries.append(ParsedEntry(problem="This RIS record has no end (ER)."))
            record = [(tag, value)]
        elif tag == "ER":
            if record is not None:
                entries.append(_ris_entry(record))
            record = None
        elif record is not None:
            record.append((tag, value))
    if record is not None:
        entries.append(_ris_entry(record, problem="This RIS record has no end (ER)."))
    return entries


def _ris_person(raw: str) -> dict[str, str] | None:
    name = _collapse(raw)
    if not name:
        return None
    if "," in name:
        family, given = (part.strip() for part in name.split(",", 1))
        given = given.rstrip(",").strip()
        return {"family": family, "given": given} if given else {"family": family}
    return {"name": name}


def _ris_entry(record: list[tuple[str, str]], problem: str | None = None) -> ParsedEntry:
    values: dict[str, list[str]] = {}
    for tag, value in record:
        if value:
            values.setdefault(tag, []).append(value)

    def first(*tags: str) -> str | None:
        for tag in tags:
            for value in values.get(tag, []):
                if _collapse(value):
                    return _collapse(value)
        return None

    files = [re.sub(r"^file://", "", path) for tag in ("L1", "L4") for path in values.get(tag, [])]
    urls = values.get("UR", [])
    entry = ParsedEntry(
        key=first("ID"),
        title=first("TI", "T1", "CT", "BT"),
        authors=[p for p in (_ris_person(a) for t in ("AU", "A1") for a in values.get(t, [])) if p],
        year=_year(first("PY", "Y1", "DA")),
        venue=_venue(first("T2", "JF", "JO", "JA")),
        abstract=first("AB", "N2"),
        doi=_doi(first("DO")),
        arxiv_id=_arxiv(*urls, first("DO"), *values.get("N1", []), first("JO", "T2")),
        url=urls[0] if urls else None,
        pdf_paths=_unique(path.strip() for path in files if _is_pdf(path.strip())),
        notes=[n for n in (_researcher_note(v) for v in values.get("N1", [])) if n],
        tags=_unique(t for kw in values.get("KW", []) for t in _tags(kw, ";")),
        problem=problem,
    )
    if not entry.problem and not entry.title:
        entry.problem = "This record has no title."
    return entry


# --- Zotero RDF ------------------------------------------------------------------------

NS = {
    "rdf": "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
    "z": "http://www.zotero.org/namespaces/export#",
    "dc": "http://purl.org/dc/elements/1.1/",
    "dcterms": "http://purl.org/dc/terms/",
    "bib": "http://purl.org/net/biblio#",
    "foaf": "http://xmlns.com/foaf/0.1/",
    "link": "http://purl.org/rss/1.0/modules/link/",
    "prism": "http://prismstandard.org/namespaces/1.2/basic/",
}
_ABOUT = f"{{{NS['rdf']}}}about"
_RESOURCE = f"{{{NS['rdf']}}}resource"
_NOT_ITEMS = {"attachment", "note"}


def _text(node, path: str) -> str | None:
    found = node.find(path, NS)
    if found is None:
        return None
    value = found.text if found.text and found.text.strip() else found.get(_RESOURCE)
    return _collapse(value)


def parse_zotero_rdf(data: bytes) -> list[ParsedEntry]:
    # Entities aren't expanded and nothing is fetched: the file is the user's.
    parser = etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=False)
    try:
        root = etree.fromstring(data, parser)
    except etree.XMLSyntaxError as exc:
        raise UnreadableExport(f"This Zotero RDF file couldn't be read: {exc.msg}.") from exc

    by_id = {node.get(_ABOUT): node for node in root if node.get(_ABOUT)}

    # Collections: each item's paths, from the tree of z:Collection parts.
    children: dict[str, list[str]] = {}
    titles: dict[str, str] = {}
    for node in root.findall("z:Collection", NS):
        about = node.get(_ABOUT)
        titles[about] = _text(node, "dc:title") or "Untitled collection"
        children[about] = [part.get(_RESOURCE) for part in node.findall("dcterms:hasPart", NS)]
    nested = {child for parts in children.values() for child in parts if child in children}
    paths: dict[str, list[list[str]]] = {}

    def walk(collection: str, trail: list[str], seen: set[str]) -> None:
        if collection in seen:
            return
        trail = [*trail, titles[collection]]
        for part in children[collection]:
            if part in children:
                walk(part, trail, seen | {collection})
            else:
                paths.setdefault(part, []).append(trail)

    for collection in children:
        if collection not in nested:
            walk(collection, [], set())

    entries = []
    for node in root:
        about = node.get(_ABOUT)
        item_type = (_text(node, "z:itemType") or "").lower()
        if not about or not item_type or item_type in _NOT_ITEMS:
            continue
        entries.append(_rdf_entry(node, about, by_id, paths.get(about, [])))
    return entries


def _rdf_entry(node, about: str, by_id: dict, collections: list[list[str]]) -> ParsedEntry:
    authors = []
    for person in node.findall("bib:authors/rdf:Seq/rdf:li/*", NS):
        if person.tag.endswith("Organization"):
            name = _text(person, "foaf:name")
            if name:
                authors.append({"name": name})
            continue
        family, given = _text(person, "foaf:surname"), _text(person, "foaf:givenName")
        if family:
            authors.append({"family": family, "given": given} if given else {"family": family})

    identifiers = [
        _collapse(ident.text) or _text(ident, "dcterms:URI/rdf:value")
        for ident in node.findall("dc:identifier", NS)
    ]
    doi = next((_doi(i) for i in identifiers if i and i.upper().startswith("DOI")), None)
    urls = [i for i in identifiers if i and "://" in i]
    venue = None
    for part in node.findall("dcterms:isPartOf", NS):
        holder = part[0] if len(part) else by_id.get(part.get(_RESOURCE))
        if holder is not None:
            venue = _text(holder, "dc:title") or venue
    description = _text(node, "dc:description")

    pdfs, notes = [], []
    for link in node.findall("link:link", NS):
        attachment = by_id.get(link.get(_RESOURCE))
        if attachment is None:
            continue
        path = _text(attachment, "rdf:resource")
        if path and _is_pdf(path, _text(attachment, "link:type")):
            pdfs.append(path)
    for reference in node.findall("dcterms:isReferencedBy", NS):
        memo = by_id.get(reference.get(_RESOURCE))
        if memo is not None:
            # As written: a plain note's line breaks are its paragraphs.
            note = note_text(memo.findtext("rdf:value", "", NS))
            if note:
                notes.append(note)

    tags = []
    for subject in node.findall("dc:subject", NS):
        tag = _collapse(subject.text) or _text(subject, "z:AutomaticTag/rdf:value")
        if tag:
            tags.append(tag)

    entry = ParsedEntry(
        key=about,
        title=_text(node, "dc:title"),
        authors=authors,
        year=_year(_text(node, "dc:date")),
        venue=_venue(venue),
        abstract=_text(node, "dcterms:abstract"),
        doi=doi,
        arxiv_id=_arxiv(*urls, doi, description, *[i for i in identifiers if i]),
        url=urls[0] if urls else None,
        pdf_paths=_unique(pdfs),
        collections=collections,
        notes=notes,
        tags=_unique(tags),
    )
    if not entry.title:
        entry.problem = "This item has no title."
    return entry
