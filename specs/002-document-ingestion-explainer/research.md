# Phase 0 Research: Document Ingestion, Viewer & Concept Explainer

Most technology decisions (parsing library, chunking strategy, Qdrant schema, provider abstraction, viewer library, chat transport, ingestion job runner) were already resolved at the platform level in [specs/001-agentic-research-platform/research.md](../001-agentic-research-platform/research.md) — this file only covers decisions specific to implementing this feature's exact scope.

## 1. Ingestion status polling vs. push

**Decision**: Frontend polls `GET /api/documents/{id}/status` every 2 seconds while a document is `processing`, stopping on `ready`/`failed`. No SSE/WebSocket for status.

**Rationale**: Status changes are infrequent (one transition, `processing → ready|failed`, per document) and not latency-sensitive the way chat tokens are — polling is far simpler to implement and test than a persistent connection for an event that fires once. Reserves streaming (research.md §6 of the platform plan) for chat, where perceived latency actually matters (SC-001).

**Alternatives considered**: SSE for status too (unnecessary complexity for a single terminal event); WebSocket (same objection, plus heavier for no benefit).

## 2. LangGraph explainer graph shape

**Decision**: A 3-node graph — `retrieve` (embed the question/selection, query Qdrant filtered by `document_id`, return top-k `chunk_ref`s) → `generate` (call the chat model with retrieved chunks + question) → `format` (attach `cited_chunk_ids`, set `status: complete`, or catch a failure and set `status: failed` with an error message). State is a single `TypedDict`: `{document_id, question, selected_text, retrieved_chunks, answer, cited_chunk_ids, status, error}`.

**Rationale**: This is the minimum graph that satisfies FR-008/FR-009 (grounded, document-scoped) and FR-011 (clean failure state) while staying independently testable per node (constitution Principle VI — assert `retrieve` returns only chunks matching `document_id`, assert `format` sets `status` correctly, without asserting `generate`'s exact wording).

**Alternatives considered**: A single-node "do everything" chain (harder to unit-test retrieval scoping in isolation, violates Principle IV's "explicit state" spirit); a multi-step agentic loop with tool-calling/self-critique (over-engineered for a single grounded-QA turn — YAGNI).

## 3. Top-k retrieval count and grounding check

**Decision**: Retrieve top 5 chunks by similarity for a given question, all filtered to `document_id`. `cited_chunk_ids` in the response is whichever of those 5 the generation step actually references (determined by asking the model to name them, not by including all 5 blindly).

**Rationale**: 5 chunks at ~500-800 tokens each keeps the prompt small enough for fast responses (SC-001) while giving the explainer enough surrounding context for typical paper sections. Having the model name which chunks it used (rather than assuming all 5 were relevant) makes SC-003's "spot-check that citations are real" meaningful rather than trivially true.

**Alternatives considered**: A fixed larger k (10+) for more recall (slower, costlier, marginal benefit for typical paper sections which are self-contained); no citation tracking at all (would make SC-003 unverifiable).

## 4. Selection-to-chat-input wiring

**Decision**: The viewer's selection handler writes the selected string into shared page-level state (e.g., a React context or lifted state in the document page component) that the `ChatPanel` input reads from; no backend round-trip is needed for this handoff (it's a pure frontend interaction per FR-007).

**Rationale**: This is purely a client-side UX requirement — introducing a backend call here would add latency and failure modes to what should be instantaneous (SC-002: 100% of the time, no manual retyping).

**Alternatives considered**: None seriously — this is a standard lifted-state pattern; no external decision needed.

## 5. Failed-ingestion cleanup

**Decision**: A `document` row that reaches `status: failed` is kept (not deleted) with its `ingestion_error` populated, so the library list can show the failure and the researcher can see why, then delete it manually via a future "remove from library" action if they choose (not built in this feature — deletion is out of scope here, matching spec.md's Out of Scope silence on document removal).

**Rationale**: Keeps the ingestion pipeline simple (no rollback/cleanup logic needed beyond setting a status) and gives the researcher visibility into failures (FR-004) rather than having them silently vanish.

**Alternatives considered**: Auto-deleting failed uploads (would hide the failure reason from the library view, contradicting FR-004's intent).

---

All Technical Context items for this feature are resolved; no `NEEDS CLARIFICATION` markers remain.
