# Feature Specification: Citations & References

**Feature Branch**: `007-citations-references`

**Created**: 2026-09-26

**Status**: Draft

**Input**: User description (plans/next_phase_plan.md, Spec 007): "Ground claims in specific source passages and produce inline citations that the researcher can click to jump to the relevant PDF location." Clarified: numbered `[1]`-style citations; citations are grounded by tracking where a note passage was quoted from, not by adding a new retrieval step to the article writer (see "Grounding mechanism" below for why).

## Grounding mechanism (why this spec differs from the original plan)

The original plan assumed the article writer already retrieves source chunks the way the explainer agent does, and just needs to attach `{document_id, chunk_id, page}` to each citation. It doesn't: `article_writer` generates purely from the researcher's notes text (see its own docstring — "neither needs a retrieval step: the input is already fully in hand") and never touches Qdrant. There is also currently no link from a note passage back to the paper it was quoted from — "Add to notes" from a PDF selection passes only the plain quoted text end-to-end (`PdfViewer` → `ResearchWorkspace` → `NotesEditor`), dropping the document/page it came from.

This spec grounds citations in **provenance capture at quote time**, not writer-time retrieval:

1. When the researcher uses "Add to notes" on a PDF selection, the app now also records `{quoted_text, document_id, page}` as a **source excerpt** tied to the project's notes.
2. When the article writer drafts or revises a section, it's given the list of the project's source excerpts alongside the notes text, and for each excerpt whose text appears (verbatim or near-verbatim) in what it writes, it emits a numbered citation.
3. Matching an excerpt's text back into generated content reuses the existing whitespace-tolerant substring matching already used for the article's Extend/Accept flow (`apps/api/app/articles/markdown.py::find_plain_text_span`) rather than fragile character offsets, since notes and articles are both freely re-edited after the fact.
4. Notes passages the researcher typed by hand (not quoted from a PDF) have no source excerpt and therefore cannot be cited — this is a real scope reduction from "ground every claim," which the next section's edge cases spell out.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Quoting a PDF passage into notes preserves where it came from (Priority: P1)

Today, selecting text in a paper and choosing "Add to notes" drops it into the notes textarea as plain text with no memory of which paper or page it came from. Going forward, that action also records the source alongside the note, invisibly to the researcher — the notes textarea looks exactly the same as before.

**Why this priority**: Every later citation in this spec depends on this provenance existing at all.

**Independent Test**: Select a passage in a PDF, choose "Add to notes," then generate an article and confirm the resulting citation's page number matches the page the passage was actually selected from.

**Acceptance Scenarios**:

1. **Given** a PDF is open to a specific page, **When** the researcher selects text and chooses "Add to notes," **Then** the app records that exact text as a source excerpt tied to that document and page, in addition to appending it to the notes textarea as before.
2. **Given** the researcher instead types a note by hand (no PDF selection involved), **When** they save, **Then** no source excerpt is recorded for that text.
3. **Given** a source excerpt was recorded, **When** the researcher edits or deletes that text in the notes textarea afterward, **Then** the recorded excerpt simply stops matching anything (see User Story 2) rather than erroring or corrupting the note.

---

### User Story 2 - Generated articles cite the papers they actually draw from (Priority: P1)

The researcher generates or revises a section of their article. Anywhere the draft's wording closely tracks a quoted excerpt from their notes, a numbered citation (`[1]`, `[2]`, …) appears inline, and a references list at the end maps each number to the source paper and page.

**Why this priority**: This is the actual value of the feature — turning the draft into something whose claims are traceable to a source.

**Independent Test**: Quote two passages from two different papers into notes, generate an article, and confirm both appear as separate numbered citations pointing to their correct papers.

**Acceptance Scenarios**:

1. **Given** the project's notes contain source excerpts, **When** the writer generates or revises a section, **Then** any generated sentence that closely matches an excerpt's text is marked with that excerpt's citation number.
2. **Given** the same source excerpt is drawn on in two different sections, **When** the article is generated, **Then** it reuses the same citation number both times rather than creating a duplicate reference entry.
3. **Given** a claim in the draft doesn't correspond to any source excerpt, **When** the article is generated, **Then** it's written without a citation marker — the writer never invents a citation for material it can't trace to an excerpt.
4. **Given** an article has citations, **When** the researcher views it, **Then** a references section lists every citation number with its paper title and page.

---

### User Story 3 - Clicking a citation opens the source page (Priority: P1)

The researcher clicks a citation number in the editor and is taken to the source paper, scrolled to the cited page.

**Why this priority**: A citation nobody can follow back to its source isn't meaningfully different from no citation.

**Independent Test**: Click a citation in a generated article and confirm the right document opens to the right page.

**Acceptance Scenarios**:

1. **Given** a citation `[1]` in the article, **When** the researcher clicks it, **Then** the corresponding paper opens (Paper peek, or navigating to the document) at the cited page.
2. **Given** the cited document has since been removed from the project, **When** the researcher clicks the citation, **Then** they see a clear message that the source is no longer available, rather than a broken/silent click.

---

### User Story 4 - The evaluator flags unsupported claims (Priority: P2)

When evaluating the draft, the evaluator's report calls out sentences that read as factual claims but carry no citation, so the researcher knows what to double-check or re-source.

**Why this priority**: Extends the existing evaluation pass; valuable but not blocking on the citation mechanism itself.

**Independent Test**: Generate an article with one cited and one uncited factual sentence, evaluate it, and confirm the report calls out only the uncited one.

**Acceptance Scenarios**:

1. **Given** a draft with both cited and uncited factual sentences, **When** the researcher evaluates it, **Then** the report lists the uncited ones as a distinct category from coverage-gap findings already in place.

---

### User Story 5 - Manually inserting a citation (Priority: P3)

The researcher can add a citation by hand — selecting a paper and page from a picker — for a sentence they wrote themselves rather than one the AI generated.

**Why this priority**: Nice-to-have completeness; the AI-generated path (User Story 2) covers the main use case.

**Independent Test**: Place the cursor in a hand-written sentence, insert a manual citation to a specific paper/page, and confirm it renders and links identically to an AI-generated one.

**Acceptance Scenarios**:

1. **Given** the cursor is in the editor, **When** the researcher inserts a citation and picks a project paper and page, **Then** a new numbered citation is added, appended to the references list, and behaves identically to an AI-generated one (clickable, listed).

### Edge Cases

- What happens to citations already in the article if the excerpt they trace to is edited beyond recognition in notes, or the source document is deleted? The citation already inserted into the article is left as-is (it's the researcher's article now, not re-validated on every load) — only *new* generation/revision passes can no longer produce that citation, and clicking an orphaned citation surfaces the "source no longer available" message from User Story 3.
- What happens when a source excerpt's text also happens to appear elsewhere for unrelated reasons (short, generic phrases)? Matching applies the same threshold already used for extend/accept matching (near-exact substring, not fuzzy keyword overlap), and very short excerpts (below a minimum length) are not eligible to become citations, to avoid spurious matches.
- What happens when the researcher regenerates the whole article? Citation numbers are reassigned in the order citations first appear in the new draft — they are not stable identifiers across regenerations.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: "Add to notes" from a PDF selection MUST record the quoted text together with its source document and page as a source excerpt, in addition to the existing plain-text append behavior.
- **FR-002**: Notes typed directly (not from a PDF selection) MUST NOT produce a source excerpt.
- **FR-003**: `article_writer`'s generate and revise-section flows MUST be given the project's source excerpts and MUST emit a numbered inline citation (`[1]`, `[2]`, …) wherever generated text closely matches an excerpt, reusing the project's existing whitespace-tolerant substring matching rather than exact-string or fuzzy matching.
- **FR-004**: The writer MUST NOT fabricate a citation for a claim that doesn't match any source excerpt.
- **FR-005**: Repeated use of the same excerpt across sections MUST reuse one citation number, not create duplicates.
- **FR-006**: The article MUST render a references section listing every citation number with the source paper's title and page.
- **FR-007**: Clicking a citation MUST navigate to the source document at the cited page, or show a clear message if the source is no longer available.
- **FR-008**: `article_evaluator` MUST flag sentences that read as factual claims but carry no citation, as a distinct finding category from existing coverage-gap checks.
- **FR-009**: The researcher MUST be able to manually insert a citation to a project paper + page from the editor toolbar, independent of the AI-generated path.
- **FR-010**: Citation numbers MUST be stable within a single draft but MAY be reassigned on full regeneration (not treated as persistent IDs across regenerations).

### Key Entities

- **Source Excerpt**: `{quoted_text, document_id, page}`, scoped to a project, created only via "Add to notes" from a PDF selection.
- **Citation**: `{number, source_excerpt_id | manual document_id+page, snippet}`, part of `Article.references` (JSONB), rendered inline as `[N]` and listed in a references section.
- **Article**: Gains a `references` field; otherwise unchanged.

## Success Criteria *(mandatory)*

- **SC-001**: Quoting a PDF passage into notes and then generating an article produces a citation pointing to the correct paper and page for that passage.
- **SC-002**: No generated citation ever points to a source excerpt that doesn't actually support the sentence it's attached to (verified by the substring match existing at generation time).
- **SC-003**: Clicking any citation opens its source at the correct page, or clearly explains why it can't.
- **SC-004**: Evaluation reports distinguish "unsupported claim" findings from existing coverage-gap findings.
