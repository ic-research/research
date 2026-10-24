# Feature Specification: Import from Zotero and Mendeley

**Feature Branch**: `015-reference-manager-import`

**Created**: 2026-10-25

**Status**: Draft

**Input**: User request (2026-10-25): "start spec 015 for Zotero/Mendeley import", chosen from the follow-ups after spec 014 (the paper library). The library's spec left "reference-manager import (Zotero, Mendeley)" out of scope, and the original library request named Mendeley as the tool researchers know.

## Where things stand

- **The library** (spec 014) holds every paper once, with categories two levels deep, each paper's own notes and highlights, and projects that use library papers without re-uploading them.
- **Papers arrive one at a time:** an uploaded PDF, an arXiv link or ID, a DOI, or a link to a PDF. Each is stored, processed for reading, Chat and meaning search, and has its details looked up (spec 011, spec 014's T006).
- **Every paper has a file.** A paper is a PDF of at most 100 pages and 20 MB; there are no reference-only entries.
- **Duplicates** are refused across the library by arXiv ID, DOI or the file's fingerprint (spec 014).
- **Finding a PDF from a DOI** (spec 009) tries the publisher's links listed by Crossref and an arXiv preprint. Unpaywall is also supported, but only when `UNPAYWALL_EMAIL` is set, and it isn't on this installation.
- **Processing costs money:** each paper's passages are embedded with the configured model (OpenAI `text-embedding-3-large` today). For a few hundred papers that's a small sum, but it isn't free, and processing takes time.

## What the exports contain (researched 2026-10-25)

- **Zotero** exports a library, a collection or selected items as BibTeX, RIS or Zotero RDF.
  - With "Export Files" ticked, it writes a folder holding the export file and a `files/` folder of the attachments, with each entry pointing to its PDF by a relative path (BibTeX `file`, RIS `L1`). Only stored attachments are copied, not linked files ([Zotero forums](https://forums.zotero.org/discussion/comment/277128), [export help](https://www.zotero.org/support/kb/exporting)).
  - Zotero RDF "with files and notes" is the most complete export and keeps the collection tree ([export help](https://www.zotero.org/support/kb/exporting)).
- **Mendeley Reference Manager** exports BibTeX, RIS or EndNote XML with **metadata only**: PDFs are not included ([Elsevier support](https://www.elsevier.support/mendeley/answer/how-can-i-export-my-library), [University of Milan guide](https://sba.unimi.it/system/files/2025-07/Importazione%20da%20Mendeley%20in%20EndNote.pdf)). PDFs come out one at a time, with annotations ([Elsevier support](https://www.elsevier.support/mendeley/answer/how-do-i-export-pdf-files-and-annotations-from-mrm)). The retired Mendeley Desktop wrote absolute paths to its PDFs.
- **Other tools** that import from these (for example Paperguide) take the BibTeX or RIS file and ask for PDFs to be added afterwards ([Paperguide help](https://helpcenter.paperguide.ai/reference-manager/import-zotero-mendeley)).

**What we take from this:** the export file plus whatever PDFs came with it is the one route that works for Zotero, Mendeley and any other reference manager, with no account access. Most Mendeley entries will need their PDF found from their DOI or arXiv ID.

## Clarifications

### Session 2026-10-25

- Q: Where does an import come from? → A: **An export file and its PDFs.** The researcher chooses what Zotero, Mendeley or another reference manager exported: a BibTeX, RIS or Zotero RDF file, alone or in the folder Zotero wrote with its `files/`. No account is connected.
- Q: What happens to entries whose PDF isn't in the export? → A: **Find an open copy, else list them.** An entry with a DOI or arXiv ID has a free copy fetched, as links do today. An entry with neither, or no copy to be found, isn't imported, and the result lists it with the reason.
- Q: How do Zotero collections and Mendeley folders come across? → A: **As categories.** Top-level collections become categories and their subcollections subcategories. Anything deeper folds into the subcategory above it. When the format carries no folders, the researcher chooses a category for the import, or names a new one.
- Q: What else comes across? → A: **Notes and tags.**
  - **Notes:** an entry's notes (Zotero child notes, BibTeX `note` and `annote`, RIS `N1`) go into the paper's own notes.
  - **Tags:** an entry's tags or keywords become subcategories of a category called Tags.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Bring a Zotero library across (Priority: P1)

From the library, the researcher chooses **Import**, and picks the folder Zotero exported (with its files), or the export file alone. Before anything is added, a summary says what will happen: how many entries, how many come with a PDF, how many will be looked for online, how many are already in the library, and which categories will be made. The researcher starts the import and can keep working: the library shows its progress, and papers appear as they're added. At the end a report lists what was imported, what was already there, and what wasn't imported and why.

**Why this priority**: It's the feature: a library built over years arrives in one step instead of paper by paper.

**Independent Test**: Export a Zotero collection of five papers with "Export Files" ticked. Import its folder. The summary says five entries, five with PDFs. Start it: five papers appear, processing and then ready, with Zotero's titles, authors, years and venues. Import the same folder again: the summary says all five are already in the library, and nothing is added.

**Acceptance Scenarios**:

1. **Given** a Zotero export folder (BibTeX, RIS or Zotero RDF, with `files/`), **When** it's chosen, **Then** the summary counts its entries, those with a PDF in the export, those to look for online, those already in the library, and those that can't be imported, before anything changes.
2. **Given** the summary, **When** the import starts, **Then** each entry with a PDF becomes a library paper, processed as an upload is, with the details from the export (title, authors, year, venue, abstract, DOI, arXiv ID) and lookups filling only what the export didn't have.
3. **Given** an import running, **When** the researcher leaves the library or closes the page, **Then** it carries on. Returning shows its progress, and papers already added are usable.
4. **Given** an entry already in the library (by DOI, arXiv ID or an identical PDF), **When** imported, **Then** no second copy is made. The existing paper is filed into the import's categories and keeps its own details.
5. **Given** a finished import, **When** its report is opened, **Then** every entry is accounted for: imported, already in the library, or not imported with a reason. The report stays available afterwards.

---

### User Story 2 - Bring a Mendeley library across (Priority: P1)

The researcher exports their Mendeley library as BibTeX or RIS, which carries no PDFs, and imports the file. Entries with a DOI or arXiv ID have a free copy downloaded. The rest are listed as needing a PDF, each with its title, so the researcher can add them by hand.

**Why this priority**: Mendeley was named in the library's original request, and its exports never carry PDFs, so without this step a Mendeley import adds nothing.

**Independent Test**: Import a RIS file of four entries: two arXiv papers, one open-access DOI, and one book chapter with no identifier. The summary says three will be looked for online and one can't be imported. After the import, three papers are in the library, and the report lists the book chapter as "no PDF in the export, and no DOI or arXiv ID to find one".

**Acceptance Scenarios**:

1. **Given** an entry with no PDF but a DOI or arXiv ID, **When** imported, **Then** a free copy is fetched as a DOI or arXiv link is today, and the paper keeps the export's details.
2. **Given** no copy can be found, **When** the import finishes, **Then** the report lists the entry with the reason (for example "no open copy found for this DOI"), with its DOI or arXiv link to follow.
3. **Given** an entry with neither a PDF nor an identifier, **When** summarised, **Then** it's counted as can't-be-imported before the import starts.
4. **Given** a path to a PDF that isn't in what was chosen (Mendeley Desktop's absolute paths, or a linked file), **When** imported, **Then** the entry is treated as having no PDF.

---

### User Story 3 - Folders become categories (Priority: P2)

Zotero collections and their subcollections arrive as the library's categories and subcategories, with each paper filed where it was. A file that carries no folders is filed under a category the researcher chooses, or a new one named for the import.

**Why this priority**: The folder tree is the researcher's own organisation; losing it means refiling everything by hand. Papers are still usable without it.

**Independent Test**: Import a Zotero RDF export with collections Quantization › Ternary and Reading list, and a third level Quantization › Ternary › 2024. The categories are Quantization, its subcategory Ternary, and Reading list; papers from Ternary › 2024 are in Ternary. A paper that was in two collections is in both categories.

**Acceptance Scenarios**:

1. **Given** collections in the export, **When** imported, **Then** each top-level collection becomes a category and each subcollection a subcategory, reusing a category of the same name (ignoring case) at the same level rather than making a second.
2. **Given** collections nested deeper than two levels, **When** imported, **Then** their papers are filed in the second-level subcategory above them, and the summary says which collections were folded.
3. **Given** an export with no folders, **When** summarised, **Then** the researcher can choose an existing category or subcategory, name a new category (offered as the file's name), or leave the papers unfiled.

---

### User Story 4 - Notes and tags come too (Priority: P3)

An entry's notes are added to the paper's own notes, and its tags or keywords become subcategories of a category called Tags, so nothing the researcher wrote or labelled is left behind.

**Why this priority**: Valuable, but the papers, their details and their folders matter more.

**Independent Test**: Import a Zotero RDF export where a paper has a child note "Check the warm-up schedule" and tags "transformers" and "to read". The paper's notes hold the note under a line saying where it came from, and the paper is in Tags › transformers and Tags › to read.

**Acceptance Scenarios**:

1. **Given** an entry with notes, **When** imported, **Then** they're added to the end of the paper's own notes, as plain text, under "From Zotero" or "From the import" with the date. Rich text is reduced to paragraphs.
2. **Given** an entry already in the library, **When** imported again, **Then** a note already added from an import isn't added a second time.
3. **Given** tags or keywords, **When** imported, **Then** each becomes a subcategory of Tags (made once, reused afterwards, matched ignoring case), and the paper is filed under each.

---

### Edge Cases

- **A PDF over 100 pages or 20 MB**, or one that can't be read: the entry isn't imported, and the report gives the same reason an upload would.
- **Several PDFs on one entry** (a paper and its supplement): the first PDF that isn't marked as supplementary is used; the others aren't imported, and the report says so.
- **Non-PDF attachments** (snapshots, EPUB, Word): ignored; an entry with only those counts as having no PDF.
- **An export with thousands of entries:** the summary says how many papers will be processed, since each is embedded with the configured model. Processing runs a few at a time so the rest of the app stays responsive.
- **An import stopped by a restart:** it resumes from the entries not yet done. Nothing already added is added again.
- **Cancelling:** stops entries not yet started; papers already added stay, and the report says which entries were never started.
- **Malformed entries** (a BibTeX entry that doesn't parse, a RIS record without a title): skipped with the reason; the rest of the file imports.
- **Two entries in one file for the same paper** (same DOI or PDF): one paper, filed into both entries' categories.
- **Encodings and LaTeX:** BibTeX accents and commands (`{\"o}`, `\&`) and RIS in UTF-8 or Latin-1 read as the text they stand for.
- **A category name used by an existing subcategory elsewhere:** names are only unique among siblings (spec 014), so a top-level category can share a subcategory's name.
- **Tags that collide with each other ignoring case** ("ML" and "ml"): one subcategory.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Researchers MUST be able to start an import from the library by choosing a BibTeX, RIS or Zotero RDF file, alone or with the folder of PDFs a reference manager exported alongside it.
- **FR-002**: Before anything is added, the system MUST summarise the import: entries; entries with a PDF; entries to look for online; entries already in the library; entries that can't be imported, with reasons; and the categories that will be made or reused.
- **FR-003**: Each importable entry MUST become a library paper processed as an upload is, with the export's details, and lookups MUST only fill details the export lacked.
- **FR-004**: An entry without a PDF but with a DOI or arXiv ID MUST have a free copy looked for as a DOI or arXiv link is today; one that can't be found MUST be reported, not imported.
- **FR-005**: No paper MUST ever be added twice: entries already in the library (by DOI, arXiv ID or identical file) or repeated within the import MUST be matched to the one paper.
- **FR-006**: Collections MUST become categories and subcategories (two levels, deeper levels folded into the second), reusing same-named categories at the same level. Imports without folders MUST be fileable under a chosen or new category, or left unfiled.
- **FR-007**: An entry's notes MUST be appended to the paper's own notes, marked with their source, once per entry.
- **FR-008**: An entry's tags or keywords MUST become subcategories of a Tags category, with the paper filed under each.
- **FR-009**: An import MUST run without the page open, show its progress in the library, survive a restart without repeating work, and be cancellable.
- **FR-010**: Every entry MUST be accounted for in a report (imported, already in the library, not imported with a reason), kept after the import finishes.
- **FR-011**: The import MUST NOT send the researcher's files or data anywhere except the lookups an arXiv or DOI link already makes (arXiv, Crossref, and Unpaywall when configured).

### Key Entities

- **Import**: one run of an import: its source file's name and format, the chosen category for unfoldered entries, its state (summarised, running, finished, cancelled), progress counts, and when it started and finished.
- **Import entry**: one record from the export: its details as read, its PDF (from the export, found online, or none), its collections, notes and tags, and its outcome (imported as a paper, matched to an existing paper, or not imported with a reason).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Importing the same export twice adds no paper, note or category the second time.
- **SC-002**: Every entry in an export appears in the report with an outcome; none is silently dropped.
- **SC-003**: A Zotero export with collections two levels deep comes across with every paper filed in the same categories it was in.
- **SC-004**: Starting an import of 500 entries takes the researcher under a minute, and it finishes without the page kept open.
- **SC-005**: Every detail an entry had in the export (title, authors, year, venue, abstract, DOI, arXiv ID) is on the imported paper.

## Assumptions

- Exports are made by the researcher on their own computer and chosen in the browser; no Zotero or Mendeley account is connected.
- Zotero RDF, BibTeX and RIS cover Zotero and Mendeley Reference Manager; EndNote XML is not read.
- PDF annotations made in Zotero or Mendeley stay in those apps (Mendeley keeps them in its own database); highlights are not imported.
- Papers keep the library's limits: PDFs of at most 100 pages and 20 MB.

## Out of Scope

- Connecting a Zotero or Mendeley account (their web APIs), and keeping a library in sync after the import.
- Reference-only entries without a PDF.
- Importing PDF annotations or highlights.
- EndNote XML, CSL JSON and other formats.
- Exporting from the library (BibTeX, RIS): a separate feature.

## Relation to Earlier Specs

- **Spec 009 (arXiv and DOI import):** reuses its download of a paper from a DOI or arXiv ID.
- **Spec 011 (author-year citations) and spec 014's T006:** an imported paper's details come from the export first; lookups fill the gaps as they do today.
- **Spec 014 (paper library):** imported papers are library papers; duplicates, categories (two levels, unique among siblings) and paper notes behave as spec 014 defines.
