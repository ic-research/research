# Feature Specification: Author-Year Citations

**Feature Branch**: `011-author-year-citations`

**Created**: 2026-10-06

**Status**: Draft

**Input**: User request (2026-10-06): "Draft the spec for author-year citations." This follows up two decisions recorded earlier. Spec 007 chose numbered `[1]` citations first. Spec 009 stored only each paper's title, adding "Authors, year and venue can be added when author-year citations or bibliography export need it."

## Where things stand

- A citation is a marker in the article that carries its paper and page (spec 007). It shows as `[N]`, numbered in order of first appearance, one number per quoted passage.
- The References panel under the article lists one line per number: the paper's title and page.
- A paper stores its title, plus the arXiv ID and/or DOI it was imported from (spec 009). It has no authors or year.
- **Markdown and Word exports carry the `[N]` markers but no reference list** (spec 008 never included one), so an exported article's citations can't be resolved.

## Clarifications

### Session 2026-10-06

- Q: Uploaded PDFs have no authors or year. How do they get them? → A: The researcher enters them by hand in an "Edit details" form on the paper. Until then, the citation falls back to the paper's title. No CrossRef title search and no AI extraction.
- Q: Should the cited page appear in the in-text citation? → A: Yes: `(Vaswani et al., 2017, p. 3)`. Every citation here comes from a quoted passage, and APA asks for a page on quoted material.
- Q: How is the style chosen? → A: Per article, with a Numbered / Author-year switch in Write, saved with the article. Each project has one article, so this is effectively per project.
- Q: Should exports get a reference list? → A: Yes, for both styles: Markdown, Word, and PDF (print). This fixes the existing gap for numbered citations too.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Switch an article to author-year citations (Priority: P1)

The researcher is writing for a venue that uses author-year citations. In Write, they switch the article's citation style from Numbered to Author-year. Every citation in the article now reads like `(Vaswani et al., 2017, p. 3)` instead of `[1]`. The References panel lists each cited paper once, alphabetically by author. Switching back restores the `[1]`, `[2]`, … numbering exactly as it was.

**Why this priority**: This is the feature. Everything else in the spec supplies the data it needs or carries it into exports.

**Independent Test**: In a project whose article has citations to two imported papers, switch to Author-year. Both citations show author, year and page, the References panel lists the two papers alphabetically, and clicking a citation still opens its page. Switch back: the article shows the same `[1]` and `[2]` as before.

**Acceptance Scenarios**:

1. **Given** an article with citations, **When** the researcher chooses Author-year, **Then** every citation shows as `(Author, Year, p. N)` following the rules in FR-004, and the choice is saved with the article (it's still Author-year after a reload).
2. **Given** an article in Author-year style, **When** the researcher switches back to Numbered, **Then** every citation shows the same number it had before, pointing to the same paper and page.
3. **Given** either style, **When** the researcher clicks a citation, **Then** its paper opens at the cited page, as today (spec 007, FR-007).
4. **Given** an article in Author-year style, **When** the researcher generates, revises, or inserts a citation by hand, **Then** the new citations appear in Author-year style too.
5. **Given** a new or existing article, **When** nothing has been chosen, **Then** it uses Numbered, so nothing changes for existing articles until the researcher switches.

---

### User Story 2 - Imported papers come with their authors and year (Priority: P1)

When the researcher imports a paper from arXiv or by DOI (spec 009), its authors and year are fetched along with its title, so author-year citations to it are right with no extra work.

**Why this priority**: Most cited papers arrive through import. Without this, every author-year citation would fall back to the title.

**Independent Test**: Import `https://arxiv.org/abs/1706.03762` and cite it. In Author-year style it reads `(Vaswani et al., 2017, p. N)`. Import a journal DOI and cite it: the published version's first author and year appear.

**Acceptance Scenarios**:

1. **Given** an arXiv import, **When** the paper is added, **Then** its authors (in order) and the year of its first arXiv version are stored with it.
2. **Given** a DOI import of the published version, **When** the paper is added, **Then** its authors and year of publication are stored, as CrossRef lists them.
3. **Given** a DOI import that fell back to the arXiv preprint (spec 009, FR-009), **When** the paper is added, **Then** the preprint's authors and year are stored, matching how its title is chosen. The researcher read the preprint, so the citation names the preprint.
4. **Given** a paper imported before this change (it has a stored arXiv ID or DOI but no authors), **When** author-year citations need it, **Then** its authors and year are looked up once by that ID, with no re-import. Until the lookup finishes (or if it fails), the citation uses the title fallback.
5. **Given** the lookup can't supply authors or a year, **When** the paper is added, **Then** the import still succeeds exactly as today. Missing details never fail an import.

---

### User Story 3 - Fill in or correct a paper's details by hand (Priority: P1)

An uploaded PDF has no authors or year, and imported details are occasionally wrong (a misspelled name, the wrong year). The researcher opens "Edit details" for the paper and enters or fixes its authors and year. Every citation to that paper updates at once, in the editor, the References panel and the next export.

**Why this priority**: Uploads are the other main way papers arrive (the clarified answer is hand entry), and a citation the researcher can't fix is worse than none.

**Independent Test**: Upload a PDF, cite it, and switch to Author-year. The citation shows the title fallback, and its References entry offers "Add details". Enter two authors and a year. The citation becomes `(Smith & Jones, 2020, p. N)`, and the entry moves to its alphabetical place.

**Acceptance Scenarios**:

1. **Given** any paper in the project, **When** the researcher opens "Edit details", **Then** they can set its title, its authors (an ordered list, each a family name and given names, or a single name for an organization), and its year, and save.
2. **Given** a paper with no authors, **When** it's cited in Author-year style, **Then** the citation uses its title, shortened to its first few words when long, with "n.d." when there's no year: `("Attention Is All…," n.d., p. 3)`.
3. **Given** a References entry for a paper missing authors or year, **When** the researcher looks at the panel, **Then** that entry is marked as missing details, with a way to open "Edit details" from it.
4. **Given** the researcher saves new details, **When** they look at the article, **Then** every citation to that paper reflects them right away, with no regeneration. The article's content isn't rewritten.

---

### User Story 4 - References that travel with the article (Priority: P2)

The References panel follows the article's style, and every export ends with the same reference list, so an article taken out of the app keeps its citations resolvable.

**Why this priority**: In-app citations (User Story 1) are usable without this. But an exported article with unresolvable citations defeats the purpose of citing at all, in either style.

**Independent Test**: With an Author-year article, export Markdown, Word and PDF. Each ends with a "References" section listing the cited papers alphabetically, matching the panel. Switch to Numbered and export again: the list is in `[1]`, `[2]` order.

**Acceptance Scenarios**:

1. **Given** Author-year style, **When** the researcher views the References panel or exports, **Then** each cited paper appears once, sorted by first author's family name, then year, then title, as `Vaswani, A., Shazeer, N., … (2017). Attention Is All You Need. arXiv:1706.03762`. The paper's DOI (as a link) or arXiv ID ends the entry when known.
2. **Given** Numbered style, **When** the researcher views the panel or exports, **Then** each number appears once in number order, with its paper's authors, year, title and page.
3. **Given** an article with no citations, **When** it's exported, **Then** no References section is added.
4. **Given** a PDF export (print), **When** the researcher prints, **Then** the References section prints after the article body.

---

### Edge Cases

- **Author counts** (APA 7): one author → `(Smith, 2020, p. 4)`; two → `(Smith & Jones, 2020, p. 4)`; three or more → `(Smith et al., 2020, p. 4)`. The References entry lists every author.
- **The same first author and year on two different papers**: years get letters in References order, `(Smith, 2020a, p. 2)` and `(Smith, 2020b, p. 9)`, matching their entries.
- **The same paper cited at different pages**: each citation shows its own page. The paper has one entry in Author-year References.
- **Adjacent citations** (`…sentence (A, 2017, p. 3)(B, 2019, p. 5)`): shown side by side. Merging them into one parenthesis is a follow-up (Principle VII).
- **Organizations as authors** (CrossRef lists some with a single `name`): used whole, never split into family and given names: `(World Health Organization, 2021, p. 7)`.
- **Names outside the Latin alphabet, accents, particles** (`van der Waals`, `Erdős`): kept exactly as given or entered. Sorting is case- and accent-insensitive.
- **A cited paper was removed from the project**: in Author-year style the citation shows `(source removed, p. 3)`, and clicking it gives today's "no longer available" message (spec 007, FR-007). It's listed last in References as a removed source.
- **A year but no authors, or authors but no year**: whatever is known is used; the title stands in for missing authors and "n.d." for a missing year.
- **arXiv lists dozens of authors** (large collaborations): all are stored, and the in-text citation uses the first and "et al.". The References entry follows APA 7: up to 20 authors in full; for 21 or more, the first 19, "…", then the last.
- **Switching style while a generate or extend is running**: the switch is disabled during any AI action, like the other toolbar controls.
- **Uncited-claim checks** (spec 007, FR-008): unchanged. They look at the citation markers, not their text, so either style works.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: An article MUST have a citation style, Numbered or Author-year, defaulting to Numbered, chosen with a switch in Write and saved with the article.
- **FR-002**: Switching style MUST NOT change which paper and page any citation points to. Switching from Author-year back to Numbered MUST give every citation the number it had before. Style is presentation; the citations themselves are unchanged.
- **FR-003**: Citations MUST render in the article's style everywhere they appear: the editor, the References panel, and every export. New citations from generate, revise or manual insert MUST use the current style.
- **FR-004**: An Author-year citation MUST read `(Family, Year, p. N)`, using "&" for two authors, "et al." for three or more, the shortened title when there are no authors, "n.d." when there's no year, and a letter suffix to tell apart the same first author and year on different papers.
- **FR-005**: A paper MUST be able to store an ordered list of authors (family and given names, or a single organization name) and a publication year, both optional.
- **FR-006**: arXiv and DOI imports MUST store the paper's authors and year from the same lookups that supply its title: arXiv's query API, or CrossRef for a DOI. A preprint fallback uses the preprint's. Missing details MUST NOT fail an import.
- **FR-007**: Papers imported before this change MUST get their authors and year by a one-time lookup of their stored arXiv ID or DOI, without re-import. The lookup's outcome MUST NOT block or fail rendering: until it succeeds, the title fallback is used. A lookup that found the service unreachable is retried when an author-year article loads, in the background and at most once a minute per paper, and the page shows the result when it arrives (follow-up, 2026-10-19).
- **FR-008**: The researcher MUST be able to edit any paper's title, authors and year. Changes MUST apply to every citation of that paper without regenerating or rewriting the article.
- **FR-009**: The References panel MUST follow the style: one entry per paper, alphabetical, for Author-year; one entry per number, in order, for Numbered. Entries missing authors or year MUST be marked, with a way to edit them.
- **FR-010**: Markdown, Word and PDF exports MUST end with a "References" section matching the References panel, and MUST add none when the article has no citations.
- **FR-011**: No author or year lookup may be made for an uploaded file; its details come only from the researcher. Lookups MUST use only the metadata services spec 009 already uses (arXiv's query API, CrossRef).

### Key Entities

- **Document**: gains `authors` (an ordered list; each entry is either a family name plus given names, or one organization name) and `year` (optional). Both are filled at import, by the one-time lookup for older imports, or by hand. They are used only for citations and references.
- **Article**: gains `citation_style` (`numbered` | `author_year`, default `numbered`). Its content and `references` are unchanged. Each citation still stores its number, paper and page, so either style can be rendered from it.

## Success Criteria *(mandatory)*

- **SC-001**: A researcher can switch an article between Numbered and Author-year and back with one control, and every citation still points to the same paper and page.
- **SC-002**: A paper imported from arXiv or by DOI is cited by its correct first author and year without any manual entry.
- **SC-003**: Any paper's details can be fixed in one place, and every citation of it reflects the fix immediately.
- **SC-004**: Every exported article with citations includes a reference list that resolves each of them.

## Out of Scope

- Other citation styles (MLA, Chicago, IEEE, custom CSL), and journal or venue names in reference entries. Spec 009 stored only what's needed; journal names have no use until a style needs them.
- BibTeX or RIS export of the references.
- Filling in an uploaded paper's details automatically, by CrossRef title search or AI extraction from the PDF (declined in Clarifications).
- Merging adjacent citations into one parenthesis.

## Relation to Earlier Specs

- **007**: Citations keep their stored form (number, paper, page). This spec adds a second way to display them. The References panel (007, FR-006) changes its layout per style.
- **008**: Exports gain a References section (FR-010). This fills a gap for numbered citations too.
- **009**: Imports now keep authors and year as well as the title, which 009 deferred until author-year citations needed them. The lookups are the same arXiv and CrossRef calls, with nothing new contacted.
