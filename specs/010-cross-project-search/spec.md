# Feature Specification: Cross-Project Search

**Feature Branch**: `010-cross-project-search`

**Created**: 2026-09-27

**Status**: Draft

**Input**: User description (plans/next_phase_plan.md, Spec 010): "As the library grows, the researcher needs to find things across projects — a passage they remember reading, a note they wrote weeks ago, or a paper by keyword. Qdrant already indexes every chunk; this feature surfaces that via a global search bar." Confirmed with the project owner: support **both** meaning-based (semantic) and exact-word (text) search.

## Clarifications

### Session 2026-09-27

- Q: Passages record only their section heading, not a page. Where does a passage result open? → A: Find it on open. The paper opens and the viewer's existing text search looks for the passage's opening words, then jumps to that page. If they can't be found, the paper opens at its first page and says which section the passage is in. No re-processing of existing papers is needed.
- Q: Should word search also cover article drafts from Write? → A: Yes. A draft match opens that project's Write studio.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Find a passage by what it said (Priority: P1)

The researcher remembers the gist of something they read, but not which paper or project it was in, e.g. "the paper that said routing collapse comes from the auxiliary loss". They type that into the search bar in the top navigation and press Enter. They get the passages from any of their papers, in any project, that are closest in meaning. Each result shows the passage, the paper and project it's from, and where it is in the paper. Opening a result takes them to that paper at that spot.

**Why this priority**: This is the case only this feature can solve. Exact words are what people forget; meaning is what they remember.

**Independent Test**: With papers in two different projects, search for a paraphrase of a sentence in one of them (not its exact wording). The right passage is among the top results, labelled with its paper and project, and opening it shows that passage.

**Acceptance Scenarios**:

1. **Given** papers in several projects, **When** the researcher submits a query that paraphrases a passage, **Then** that passage appears among the results, labelled with its paper, project, and location.
2. **Given** a result, **When** they open it, **Then** the paper opens in its project's workspace at the page where the passage appears, found by searching the paper's text for the passage's opening words.
3. **Given** a passage whose words can't be found in the paper's text (e.g. the PDF's text layer differs from the extracted text), **When** they open it, **Then** the paper opens at its first page with a short note naming the passage's section ("This passage is in 1. Introduction"), rather than silently landing somewhere unrelated.
4. **Given** a query that matches nothing closely, **When** they submit it, **Then** no loosely related passages are shown just to fill the list: passages below a minimum similarity are left out, and "No close matches" is shown.

---

### User Story 2 - Find a project, paper, or note by its words (Priority: P1)

The researcher remembers a word or phrase: part of a paper's title, a project name, or something they wrote in their notes or an article draft. As they type, matching projects, papers, notes, and drafts appear, with the matched words highlighted in a short snippet. Opening a match takes them there: a project opens its workspace, a paper opens in the viewer, a note opens its project on the Notes tab, and a draft opens its project's Write studio.

**Why this priority**: The everyday case, and it works without any AI provider at all.

**Independent Test**: Type a word that appears in one project's notes, another project's draft, and a third paper's title. All three show up grouped under their projects, with the word highlighted, and each opens in the right place.

**Acceptance Scenarios**:

1. **Given** a word that appears in a project's title, a paper's title, a project's notes, or its article draft, **When** the researcher types it, **Then** those matches appear as they type, without pressing Enter, case-insensitively, with the matching words highlighted.
2. **Given** a note match, **When** they open it, **Then** its project opens with the Notes tab showing. **Given** a draft match, **Then** the project's Write studio opens.
3. **Given** a query of fewer than 2 characters, **When** they type it, **Then** nothing is searched yet.

---

### User Story 3 - See results organized by project (Priority: P2)

Results from both kinds of search appear together, grouped under the project they belong to, so the researcher sees at a glance which project a remembered thing lives in.

**Why this priority**: Makes a mixed result list readable, but each search already works without it.

**Independent Test**: A query that matches things in two projects shows two groups, each headed by its project's name, with the best-matching project first.

**Acceptance Scenarios**:

1. **Given** matches in several projects, **When** results are shown, **Then** they're grouped by project, and groups are ordered by their best match.
2. **Given** a project with both word matches and passage matches, **When** it's shown, **Then** word matches (titles, notes, drafts) come before passages.

---

### Edge Cases

- **Meaning search unavailable**: no embedding API key, the provider is down, the vector store is down, or the embedding model in Settings no longer matches the one the papers were indexed with. Word matches still appear. A short note says meaning results are unavailable and why, e.g. "Meaning search needs the embedding model the papers were indexed with". The search never shows an error in place of the results it can give.
- **Deleted papers never appear.** The vector store can hold passages from papers that have since been deleted (found while writing this spec: a paper deleted mid-ingestion left 21 orphaned passages). Results only ever include papers that currently exist.
- **Papers still processing, or that failed to process**: they're found by title. Their passages aren't searchable until processing finishes, which is expected and needs no message.
- **Uploaded Word (.docx) papers** (the upload dialog now takes PDFs only, but older ones may exist): their passages are searchable. With no fixed pages to jump to, a passage opens the paper with the section note, as in User Story 1 scenario 3.
- **A passage whose opening words appear more than once in the paper** (e.g. a repeated heading): the paper opens at the first occurrence, which is on or before the passage.
- **A very common word** (e.g. "the"): text results are capped per kind, with a "more in this project" count rather than an endless list.
- **Markdown or HTML in stored text**: passages are stored as markdown, and drafts as HTML. Snippets show readable text, never `**` or tags.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The top navigation MUST have a search box available on every page.
- **FR-002**: Text search MUST match case-insensitively on project titles, paper titles, note content, and article drafts (title and text) across all projects, for queries of at least 2 characters, updating as the researcher types (debounced).
- **FR-003**: Meaning search MUST embed the query with the configured embedding model and search the passages of every paper in every project. It MUST run only when the researcher submits the query (Enter), not on every keystroke, because each meaning search is a paid call to the embedding provider.
- **FR-004**: Meaning results below a minimum similarity MUST NOT be shown.
- **FR-005**: Results MUST include only papers and projects that currently exist, whatever the vector store still holds.
- **FR-006**: Results MUST be grouped by project, groups ordered by best match, word matches before passages within a group.
- **FR-007**: Each result MUST name what it is (project, paper, note, draft, or passage) and where it's from (project, and paper for a passage), with a readable snippet (markdown and HTML removed), highlighting the matched words for word matches.
- **FR-008**: Opening a result MUST go to it: a project → its workspace; a paper → the paper in its project's viewer; a note → its project on the Notes tab; a draft → its project's Write studio; a passage → its paper at the page found by searching the paper's text for the passage's opening words, or, when they can't be found, its first page with a note naming the passage's section.
- **FR-009**: When meaning search can't run, word matches MUST still be shown, with a short explanation. Search MUST never fail as a whole because one of the two kinds did.
- **FR-010**: Search MUST NOT add infrastructure. It uses the existing Postgres and the existing vector collection, whose passages already carry their project.

### Key Entities

- **Search result** (not stored): kind (project / paper / note / draft / passage), project id and title, paper id and title where relevant, snippet, and for passages the section heading and similarity.
- **Passage** (existing): an indexed chunk of a paper. It records its paper, project, text (as markdown), and a *section heading* as its location (e.g. "1. Introduction", or "chunk 12" when the paper has no headings). **It does not record a page number**: parsing converts the whole PDF to one markdown document before chunking, so page boundaries are gone by then.

## Success Criteria *(mandatory)*

- **SC-001**: A researcher can find a passage they remember from any project, without knowing which project it's in, by describing it in their own words.
- **SC-002**: Word matches appear while typing, fast enough to feel immediate on a single-user library (well under a second).
- **SC-003**: A search never shows a deleted paper or a passage from one.
- **SC-004**: With the embedding provider unavailable, search still finds projects, papers, notes, and drafts by their words, and says why meaning results are missing.
- **SC-005**: Opening a passage lands on the page that contains it whenever the paper's text layer contains the passage's opening words. When it doesn't, the researcher is told which section to look in.

## Out of Scope

- Filters (kind, project, date), saved searches, and search history.
- Meaning search over notes or drafts: only paper passages are embedded today, and embedding notes on every save is a separate decision.
- Searching inside one open paper: the viewer's own find already does this.

## Relation to the Original Plan

- The plan says `project.name`; the field is `title`.
- The plan says "Qdrant cross-collection query". There's one shared collection whose passages already carry `project_id`, so meaning search drops the per-document filter chat uses rather than querying several collections.
- The plan promises links "to the relevant paper/page". Pages aren't recorded (see Key Entities), so, as clarified, the page is found when the passage is opened rather than stored.
- The plan's text search covered project names, paper titles, and notes; article drafts were added in Clarifications.
- The plan's `type=papers|notes|all` filter is left out of the UI (Out of Scope). Whether the API keeps it is a planning detail.
