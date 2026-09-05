# Phase 0 Research: Agentic AI Research Platform

Each unknown from the Technical Context is resolved below as Decision / Rationale / Alternatives Considered.

## 1. PDF/Docx → normalized text conversion (FR-001)

**Decision**: Use `pymupdf4llm` (built on PyMuPDF) for PDF → Markdown, and `python-docx` + a simple paragraph/heading-to-Markdown mapper for Docx. Both feed the same downstream "normalized Markdown" shape so chunking (below) is format-agnostic.

**Rationale**: `pymupdf4llm` preserves headings/structure well enough to keep semantic chunk boundaries meaningful (important for FR-005 grounding and citation), is pure-Python-installable (no external OCR/Java dependency), and is fast enough for the 100-page/20MB ceiling (SC-007) without needing a hosted parsing API — keeping the platform local-first (Principle V).

**Alternatives considered**: `unstructured` (heavier dependency footprint, pulls in many optional extras for formats we don't need); `docling` (strong layout fidelity but heavier runtime and slower on CPU-only local setups); calling a hosted parsing API (rejected — violates local-first simplicity for no clear benefit at this document-size ceiling).

## 2. Chunking strategy (FR-002)

**Decision**: Markdown-header-aware recursive chunking (LangChain's `MarkdownHeaderTextSplitter` followed by `RecursiveCharacterTextSplitter` as a fallback within long sections), target ~500–800 tokens per chunk with ~15% overlap.

**Rationale**: Research papers have strong section structure (Abstract, Methods, Results...); splitting on headers first keeps a chunk's content topically coherent, which directly improves explainer grounding (SC-003). The size/overlap band is a well-established default for retrieval-augmented QA and avoids over-fragmenting short sections.

**Alternatives considered**: Fixed-size character chunking only (simpler but frequently splits mid-argument, hurting grounding quality); sentence-window retrieval (better precision but adds indexing complexity not justified at this stage — YAGNI, Principle VII).

## 3. Vector store schema (FR-002, FR-015)

**Decision**: One shared Qdrant collection (`document_chunks`) with a required `document_id` payload field on every point; all retrieval queries filter by `document_id`. Payload also carries `chunk_index` and a `source_locator` (page number / heading path) for citation/grounding checks.

**Rationale**: A single collection with payload filtering is simpler to operate (one schema, one set of indexes) than per-document collections, and Qdrant's payload filtering is efficient at the realistic scale here (tens to low hundreds of documents, Technical Context Scale/Scope). This also makes FR-015's "never mix context across documents" mechanically enforced at the query layer, not just a prompt instruction.

**Alternatives considered**: Per-document collections (cleaner isolation but operationally heavier — collection-per-document management, migrations — with no retrieval-quality benefit at this scale).

## 4. LLM / embeddings provider abstraction (FR-017, Principle III)

**Decision**: A single `app/providers/llm.py` and `app/providers/embeddings.py`, each exposing a `get_chat_model() -> BaseChatModel` / `get_embeddings() -> Embeddings` factory that reads a `MODEL_PROVIDER` env var (e.g. `anthropic`, `openai`, `ollama`) and returns the corresponding LangChain integration class with its API key/model name from env. All agent graphs and the ingestion embedder call only these two factories.

**Rationale**: LangChain already standardizes the `BaseChatModel`/`Embeddings` interfaces across providers, so this factory is a thin, low-risk layer — exactly enough to satisfy Principle III (provider swap = env var change) without building a bespoke abstraction. SC-006 becomes directly testable: swap `MODEL_PROVIDER` and rerun the same test suite.

**Alternatives considered**: A custom-built provider interface independent of LangChain (more control, but duplicates what LangChain already provides — rejected under YAGNI); hardcoding one provider now and abstracting later (rejected — explicitly ruled out by the clarified requirement FR-017/SC-006).

## 5. PDF viewer + text-selection capture (FR-003, FR-004)

**Decision**: `react-pdf` (React bindings over `pdf.js`) for rendering, using the browser's native `window.getSelection()` inside the rendered text layer to capture the selected span, then lifting that string into the chat input's state on `mouseup`/`selectionchange`.

**Rationale**: `react-pdf` is the most widely used, actively maintained React PDF renderer with a text layer that supports native selection out of the box — no custom text-extraction/highlighting engine needed. Using the browser's native selection API is far simpler and more robust than a custom coordinate-based text-extraction approach, and degrades gracefully per the spec's edge case (figure/table spans — native selection simply returns whatever text nodes are selectable).

**Alternatives considered**: `pdf.js` directly without React bindings (more control, more boilerplate for no real benefit); a canvas-only renderer with custom selection (rejected — canvas text isn't natively selectable, would require reimplementing selection).

## 6. Chat transport (FR-005, FR-019)

**Decision**: Server-Sent Events (SSE) streaming from a FastAPI endpoint for chat responses, with a distinct terminal "error" event the frontend renders as the inline error + retry state (FR-019).

**Rationale**: SSE is simpler to implement and debug than WebSockets for a one-directional (server→client) token stream, works over plain HTTP, and FastAPI/Starlette support it natively. A single-user local app has no need for WebSocket's bidirectional/multiplexing benefits.

**Alternatives considered**: WebSockets (more complex, no benefit for one-way streaming here); plain non-streamed JSON response (simpler but worse perceived latency for longer explanations — rejected since chat responsiveness is a named success criterion, SC-001).

## 7. Ingestion job execution (FR-001, FR-002, SC-007)

**Decision**: Ingestion runs as a background task via a lightweight Redis-backed queue (`arq`, an asyncio-native Python task queue) so the upload HTTP call returns immediately with a `pending` status; the frontend polls (or subscribes via SSE) for ingestion status (Edge Case: "ingestion in progress" UI state).

**Rationale**: A 100-page document's parse+chunk+embed pipeline can take longer than is reasonable to hold an HTTP request open for; a background job keeps the API responsive and matches the spec's explicit ingestion-in-progress UX requirement (User Story 1, Acceptance Scenario 3). `arq` is chosen over Celery for being asyncio-native (matches FastAPI's async style) and far lighter to operate for a single-user local deployment.

**Alternatives considered**: Celery (heavier, sync-worker-oriented, more operational surface than needed here); synchronous in-request processing (rejected — blocks the UI and risks HTTP timeouts near the 100-page ceiling).

## 8. Notes autosave persistence (FR-008)

**Decision**: Frontend debounces note edits (e.g., 750ms after last keystroke) and PATCHes the note content to the backend; the backend does a straightforward upsert of the note's content in Postgres. No operational-transform/CRDT merge logic (per the clarified out-of-scope decision on multi-tab conflicts).

**Rationale**: Debounced autosave is the simplest mechanism that satisfies FR-008's "no explicit save step, no data loss" requirement for the supported single-tab-editing flow; anything more (CRDTs, real-time sync) was explicitly scoped out during clarification.

**Alternatives considered**: Client-side-only persistence (localStorage) with periodic sync (rejected — durability requirement (SC-004) is stronger with server-side persistence as the source of truth); full CRDT-based collaborative editing (explicitly out of scope).

## 9. Testing frameworks

**Decision**: `pytest` + `pytest-asyncio` for backend contract/integration/unit tests; Playwright for frontend end-to-end flows (selection→chat, note-extend-accept, article generation); Vitest + React Testing Library for frontend component unit tests.

**Rationale**: Standard, well-supported choices for FastAPI/Next.js stacks respectively; Playwright specifically handles the cross-component flows (viewer selection driving chat state) that unit tests can't meaningfully cover.

**Alternatives considered**: Cypress instead of Playwright (comparable, but Playwright's multi-browser support and first-class async/await API fit an SSE-streaming chat UI better).

---

All Technical Context items are resolved; no `NEEDS CLARIFICATION` markers remain.
