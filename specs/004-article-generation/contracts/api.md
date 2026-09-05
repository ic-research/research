# API Contract: Article Generation & Evaluation

Narrows the platform's [contracts/api-overview.md](../001-agentic-research-platform/contracts/api-overview.md) "Articles" group to this feature's exact scope. Unauthenticated (Principle V).

## POST /api/documents/{document_id}/article

Generate (or regenerate, replacing the existing one) a draft article from the document's notes (FR-001–FR-005).

**Response `201`**:
```json
{ "id": "uuid", "title": "string", "sections": [{ "heading": "string", "content": "string" }], "updated_at": "iso8601" }
```

**Response `409`** if the document has no note content yet (FR-002):
```json
{ "error": "no_notes", "message": "Write some notes before generating an article." }
```

**Response `502`** if the generation call fails/times out (FR-015) — no article row is created/overwritten:
```json
{ "error": "generation_failed", "message": "string" }
```

## GET /api/documents/{document_id}/article

Fetch the current article and, if one exists, its evaluation report with a staleness flag.

**Response `200`**:
```json
{
  "id": "uuid", "title": "string",
  "sections": [{ "heading": "string", "content": "string" }],
  "updated_at": "iso8601",
  "evaluation": {
    "coverage_gaps": ["string"], "unsupported_claims": ["string"],
    "overall_assessment": "string", "stale": false
  } | null
}
```

**Response `404`** if no article exists yet for this document.

## POST /api/articles/{article_id}/evaluate

Evaluate the current article against the document's notes (FR-006–FR-011), replacing any existing evaluation report.

**Response `200`**: the `evaluation` object shape from `GET .../article` above (with `stale: false`, since it was just produced against the current article).

**Response `502`** if the evaluation call fails/times out — the existing evaluation report (if any) is left untouched:
```json
{ "error": "evaluation_failed", "message": "string" }
```

## POST /api/articles/{article_id}/sections/{index}/revise

Revise one section in place (FR-012–FR-014).

**Request**: `{ "instruction": "string | null" }`

**Response `200`**: the full updated article, same shape as `POST .../article`'s response.

**Response `404`** if `index` is out of range for the current article's sections (FR-014):
```json
{ "error": "section_not_found", "message": "string" }
```

**Response `502`** if the revision call fails/times out (FR-013, FR-015) — `sections` is completely unchanged:
```json
{ "error": "revision_failed", "message": "string" }
```

## Cross-cutting rules

- Every operation is scoped to the `document_id`/`article_id` in the URL — never another document's article or notes (consistent with FR-012/FR-015 of the platform baseline spec).
- A failed generation, evaluation, or revision call MUST leave all prior rows (`article`, `evaluation_report`) exactly as they were — writes only happen after the corresponding agent call succeeds (FR-015, SC-005).
- Regenerating or revising the article never touches `evaluation_report` directly — only `POST .../evaluate` writes to it. Staleness is computed at read time by comparing `evaluation_report.evaluated_article_version` to the article's current `updated_at`, never stored as its own flag.
