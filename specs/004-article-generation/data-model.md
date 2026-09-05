# Phase 1 Data Model: Article Generation & Evaluation

## article

Maps to spec's **Article** entity (FR-001–FR-005). One row per `document`.

| Field | Type | Notes |
|---|---|---|
| id | UUID, PK | |
| document_id | UUID, FK → document.id, unique | unique enforces "at most one current article" (research.md §2) |
| title | text | |
| sections | JSONB | ordered array of `{heading: string, content: string}` (research.md §1); a section's id for revision purposes is its array index |
| updated_at | timestamptz | set on generation and on every section revision — this is what `evaluation_report.evaluated_article_version` is compared against (FR-011) |

**Lifecycle**: created or fully overwritten by `POST /api/documents/{id}/article` (regeneration replaces `title`/`sections`/`updated_at` in place — same row, same id, per FR-005's "replaces the old one"). A single section's `content`/`heading` at one array index is overwritten by a section-revise request, which also bumps `updated_at`.

## evaluation_report

Maps to spec's **Evaluation Report** entity (FR-006–FR-011). At most one row per article (research.md §2), but — unlike `note_proposal` — **not deleted** when the article changes; only overwritten by a new evaluate request.

| Field | Type | Notes |
|---|---|---|
| article_id | UUID, PK, FK → article.id | 1:0..1 with article, structurally enforcing "at most one report" |
| coverage_gaps | JSONB | array of strings — note topics missing from the draft (FR-007) |
| unsupported_claims | JSONB | array of strings — draft content not traceable to the notes (FR-008) |
| overall_assessment | text | always populated, including the "no issues found" case (FR-009) |
| evaluated_article_version | timestamptz | snapshot of `article.updated_at` at evaluation time — compared against the article's current `updated_at` to compute staleness (FR-011); not stored as a boolean since "stale" is a derived comparison, not new information |
| created_at | timestamptz | |

## Validation rules carried over from spec

- `POST /api/documents/{id}/article` MUST reject (without creating/overwriting a row) a document with no note content (FR-002) — checked before generation runs, not after.
- `POST /api/articles/{id}/sections/{index}/revise` MUST reject an out-of-range `index` with a clear message (FR-014) before invoking the revision agent.
- A revision failure MUST NOT modify `article.sections` at all (FR-013, FR-015) — the API only writes the target index after the agent call succeeds.
- `evaluation_report` is staleness-flagged, not staleness-stored: the API computes `stale = evaluation_report.evaluated_article_version != article.updated_at` on read, rather than persisting a stale flag that could itself go out of sync.

## Relationships

```
document 1──0..1 article
article  1──0..1 evaluation_report
```
