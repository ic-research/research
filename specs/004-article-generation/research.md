# Phase 0 Research: Article Generation & Evaluation

Most infrastructure decisions were already made in prior features' research.md files. This covers only what's specific to article generation/evaluation.

## 1. Article structure representation

**Decision**: `article.sections` is a JSONB array of `{heading: string, content: string}` objects, in order. A section's identity for revision purposes is its position (0-based index) in that array — no separate section-id field.

**Rationale**: The spec requires an ordered list of headed sections and per-section revision; a JSONB array already carries order for free, and an index is a stable, simple identifier for "the 3rd section" without inventing IDs the frontend and backend both have to keep in sync. Matches the note-extender's economy of design (no more structure than the current requirements need).

**Alternatives considered**: A separate `article_section` table with its own primary keys (rejected — adds a join and id-management for a use case, single-document-scoped ordered content, that a JSONB array already models directly; would only be justified if sections needed independent querying, which nothing here requires).

## 2. One current article, one current evaluation report

**Decision**: `article.document_id` is unique (1:0..1 with document, mirroring `note`). `evaluation_report.article_id` is that table's primary key (1:0..1 with article, mirroring `note_proposal`'s pattern) — but unlike `note_proposal`, an `evaluation_report` is NOT deleted when the article changes; it is only overwritten by a **new** evaluate request. A `evaluated_article_version` timestamp on the report (snapshotting the article's `updated_at` at evaluation time) is compared against the article's current `updated_at` to detect staleness (FR-011).

**Rationale**: The spec's Story 2 Acceptance Scenario 4 explicitly wants a stale evaluation to remain visible but marked as outdated, not silently disappear the moment the draft changes — so regenerate/revise must leave the existing report alone, and only a fresh evaluate call replaces it. Comparing timestamps is the simplest staleness check that needs no extra state beyond one column.

**Alternatives considered**: Deleting the evaluation report whenever the article changes (rejected — directly contradicts the acceptance scenario, which wants the old report visible-but-flagged, not gone); keeping a full history of evaluation reports (rejected — spec's Out of Scope explicitly excludes draft/version history, and nothing requires more than "the latest evaluation, and whether it's current").

## 3. Revision as a variant of the notes-to-article agent, not a third agent

**Decision**: `app/agents/article_writer/graph.py` hosts two LangGraph graphs — `generate` (produces the full article from notes) and `revise_section` (produces a replacement for one section, given that section's current content, the requested instruction, and the full note for context) — sharing one module and its prompt-building helpers.

**Rationale**: The spec describes generation and section-revision as capabilities of the same "notes-to-article agent," not as a separate third named agent (unlike evaluation, which the spec explicitly calls a distinct "article-evaluation agent"). Keeping them in one module avoids duplicating prompt-context-assembly code between two capabilities that are really the same agent operating at two different granularities (whole draft vs. one section).

**Alternatives considered**: A single graph with a conditional entry point for "generate vs. revise" (rejected — the two operations have different inputs/outputs — full notes → full draft vs. one section + instruction → one section — so two small graphs are clearer than one graph branching on a mode flag).

## 4. Evaluation grounding and output shape

**Decision**: `article_evaluator`'s single `evaluate` node is given the full note content and the full current article (all sections concatenated with their headings) in one prompt, and returns structured output: `coverage_gaps: list[str]`, `unsupported_claims: list[str]`, `overall_assessment: str`. Empty lists plus an explicit "no issues found" `overall_assessment` satisfy FR-009's "clearly state when no issues are found" — the response shape itself is never ambiguous about whether it ran.

**Rationale**: Structured output (the same `with_structured_output` pattern the explainer and note-extender-adjacent features already use) makes "no gaps" and "no claims" unambiguous empty lists rather than requiring the frontend to parse free text for absence-of-issues, directly serving SC-006.

**Alternatives considered**: Free-text-only evaluation output (rejected — pushes the "did it find anything or not" determination onto brittle text parsing, risking SC-006's "always states plainly" guarantee).

## 5. Section revision context

**Decision**: `revise_section`'s prompt includes the full note content, the full current article (for surrounding context/consistency), the target section's current heading/content, and the researcher's optional instruction. It returns only the replacement `{heading, content}` for that one section.

**Rationale**: Giving the model the whole article (not just the isolated section) lets a revision stay consistent in tone/terminology with the rest of the draft, while the API layer (not the model) is what actually guarantees FR-013's "every other section untouched" — the model's output only ever overwrites the one targeted array index.

**Alternatives considered**: Giving the model only the target section with no surrounding context (rejected — risks a revision that reads inconsistently with the rest of the draft; the full-article context costs one more field in the prompt, not a new architectural component).

---

All Technical Context items are resolved; no `NEEDS CLARIFICATION` markers remain.
