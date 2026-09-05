# Efficio Research Constitution

## Core Principles

### I. Spec-Driven Development
Every feature moves through the Spec Kit lifecycle before code is written: `/speckit-specify` → (optional `/speckit-clarify`) → `/speckit-plan` → `/speckit-tasks` → `/speckit-implement`. No feature branch merges functional code that does not trace back to an approved `spec.md` and `plan.md` in `specs/`. Specs describe user-observable behavior and requirements, never implementation details (no library names, schemas, or API shapes in `spec.md`).

### II. Human Stays the Editor of Record
This is a research-reading and writing **aid**, not an autonomous agent. AI may explain, suggest, extend, and draft only when the user explicitly triggers it (selecting text, clicking "extend", requesting a draft). AI never autonomously writes to the user's notes, modifies a note the user is actively editing, or publishes an article without an explicit user action. Every AI-authored block of text (chat explanation, extended note passage, generated article draft) MUST be visually distinguishable from user-authored text and MUST be accepted, edited, or discarded by the user before it is treated as final content.

### III. Provider-Agnostic AI Layer
All LLM calls and embedding generation go through a LangChain provider abstraction (chat model / embeddings interfaces), configured via environment variables. No application code, agent node, or API route may import a vendor SDK (Anthropic, OpenAI, etc.) directly. Swapping the configured provider or embedding model must never require touching agent, API, or frontend code — only configuration.

### IV. Composable Agents, Explicit State
Every agentic capability (concept explainer, concept visualizer, notes-to-article, article evaluator) is a LangGraph graph with an explicit, typed state schema and named nodes — never an ad-hoc prompt chain buried in a route handler. Each graph is independently invocable and testable outside the HTTP layer. Cross-agent orchestration ("harness engineering") lives in one shared module, not duplicated per agent.

### V. Local-First, Single-User Simplicity
The system runs for one user on their own machine (or a single self-hosted deployment) with no accounts, sessions, or multi-tenant data isolation in this phase. Do not add auth, per-user scoping, or roles speculatively. If multi-user support is ever needed, it is a new spec, not a retrofit assumption baked in early.

### VI. Test the Contract, Not the Model
Automated tests cover deterministic contracts: PDF/Docx parsing output shape, chunking boundaries, vector store read/write, API request/response schemas, LangGraph state transitions, and UI interaction flows (selection → chat populate, note save/extend). Tests must NOT assert exact LLM output text; assert structure, presence, non-emptiness, and error handling instead.

### VII. Simplicity and YAGNI
Prefer the smallest architecture that satisfies the current spec. Do not add caching layers, queues, or new services ahead of a demonstrated need (e.g., Redis is used only where a spec calls for it — caching embeddings/chat responses or a task queue for ingestion — not by default in every feature). Complexity introduced beyond a spec's stated requirements must be justified in that feature's `plan.md`.

## Technology Constraints

- **Frontend**: Next.js + Tailwind CSS. UI state for the PDF viewer, chat panel, and notes editor lives in the frontend; no server-rendered business logic beyond data fetching.
- **Backend**: FastAPI (Python), exposing REST (or streaming, for chat) endpoints consumed by the Next.js frontend. All agent orchestration (LangChain/LangGraph) runs in the backend, never in the browser.
- **Relational data**: PostgreSQL — papers/documents metadata, notes, articles, and their revision history.
- **Vector store**: Qdrant — chunk embeddings for ingested papers/documents, one collection per document or a shared collection with document-id filtering (decided per feature plan).
- **Cache/queue**: Redis — used where a specific feature plan justifies it (e.g., background ingestion jobs, response caching), not a default dependency of every request path.
- **Agent orchestration**: LangChain (provider abstraction, retrieval) + LangGraph (agent graphs/state machines).
- Additional libraries may be introduced under any layer above, but the six anchors above are fixed for this project and may not be swapped without a constitution amendment.

## Development Workflow

- Each of the platform's feature slices (ingestion + vector store, PDF viewer + concept explainer/visualizer, notes editor + AI-extend, notes-to-article + evaluator) gets its own `specs/NNN-feature-name/` directory with `spec.md`, `plan.md`, `tasks.md`, produced via the Spec Kit skills in order.
- `/speckit-plan` for any feature must explicitly state how it satisfies Principles III (provider-agnostic) and IV (composable agents) where the feature touches AI.
- Before `/speckit-implement`, run `/speckit-analyze` (or manually re-read `spec.md`/`plan.md`/`tasks.md`) to confirm no drift between the three artifacts.

## Governance

This constitution supersedes ad-hoc technical decisions made in chat or in code review. Any deviation from a Core Principle or Technology Constraint must be called out explicitly in the relevant feature's `plan.md` with a stated reason, or the constitution must be amended first via `/speckit-constitution`. Amendments require a version bump and a one-line changelog entry appended below.

**Version**: 1.0.0 | **Ratified**: 2026-09-05 | **Last Amended**: 2026-09-05
