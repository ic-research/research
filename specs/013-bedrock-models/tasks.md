# Tasks: Amazon Bedrock Models and Per-Task Model Choice

- [x] T001 Spec, clarifications (Bedrock API key and region, chat and embeddings, a live list, per-task models with a default) and plan. Checked first:
  - **Model calls:** all six chat-model call sites (in five agent functions) and the three embedding call sites. The agents report failures as `str(exc)`, and their routes return them as 502s that the UI already shows.
  - **Index:** the single Qdrant collection, shared by ingestion, Chat retrieval and meaning search. `ChunkRef` keeps every chunk's text in Postgres, so an index can be rebuilt without the PDFs.
  - **Switching embeddings today** quietly breaks search, or fails ingestion when the vector size changes.
  - **langchain-aws 1.9.0:** its source accepts a Bedrock API key (`api_key`) for both runtime and control-plane clients. `BedrockEmbeddings` takes a ready `client`. It requires `langchain-core>=1.6.10`, and 1.6.5 is installed.

## Foundation

- [x] T002 Dependencies: add `langchain-aws==1.9.0`, bump `langchain-core` to satisfy it, and rebuild the api and worker images. Then run the full backend suite and e2e suite on the bump alone, before any feature code.
  - **Local venv:** `langchain-aws` 1.9.0 is pinned exactly, because it relies on botocore internals. The `langchain-core` minimum is now 1.6.10. pip changed only `langchain-core` (1.6.5 → 1.6.12), `langsmith` (0.14.1 → 0.14.11) and the new boto stack (`boto3`/`botocore` 1.43.114). `pip check` is clean.
  - **No-network smoke test:**
    - `ChatBedrockConverse(api_key=…)` builds a `bedrock-runtime` client with `auth_scheme_preference=httpBearerAuth`;
    - `BedrockEmbeddings` takes a client from `create_aws_client(api_key=…)`;
    - all four existing providers still build structured-output models.
  - **The image is resolved fresh on every build**, because `pyproject` only sets minimums. So it moved further than the venv: `openai` 3.19 → 3.35, `langchain-openai` 1.6 → 1.7, `anthropic` 1.8 → 1.15, `pydantic` 2.13 → 2.14, `fastapi` → 0.148.
  - **Found on the first image build:** `pymupdf4llm` 2.0 (released since the last build) no longer depends on PyMuPDF. The app imports `fitz` directly (parsing, page search, documents), so the image had no `fitz` at all, and 2 test modules failed to import. Any rebuild would have hit this, with or without Bedrock. Fixed by declaring `pymupdf>=1.24` and capping `pymupdf4llm<2`. The image is back on 1.28.2 for both, the versions the running app uses.
  - **Suites:**
    - backend: 823 passed in the venv before and after the bump, and 823 in the new image (run in a throwaway container with every provider key blanked);
    - e2e: 148/148.
  - **The running api and worker containers are still on the old image** until they're recreated.
- [x] T003 Migration `0016` and runtime (FR-004, FR-007):
  - **Columns:** `provider_settings.bedrock_api_key`, `bedrock_region` and `task_models` (JSONB).
  - **Tables:** `embedding_index` and `embedding_index_document`, with a partial unique index on `active`.
  - **Runtime:** `ProviderRuntime` gains the Bedrock fields and `task_models`, plus `ModelChoice` and `model_for(task)`. `.env` gets `BEDROCK_API_KEY` and `BEDROCK_REGION`, and `bedrock` becomes a valid `MODEL_PROVIDER`.
  - **Catalog:** curated models gain an `images` flag.
  - **Tests** in `test_task_models.py`:
    - a task with no override resolves to the default;
    - an override wins for its task only;
    - Settings values beat `.env` for the Bedrock key and region;
    - a row saved before this migration resolves every task to its old chat model.
  - **Done 2026-10-19.**
    - **Migration:** `0016` adds the Bedrock key and region, `task_models`, and a fourth column, `chat_model_accepts_images`. The default model has no JSON entry to carry its image flag, so it gets a column (plan updated). It also creates the two tables. Their `ON DELETE CASCADE` foreign keys mean a deleted paper or index takes its rows with it. A partial unique index allows only one active index.
    - **Runtime:**
      - `ModelChoice`, `TASKS`, `model_for(task)`, `follows_default(task)`, `default_choice()`;
      - `parse_task_models()` ignores unknown tasks and malformed entries, so that task follows the default instead of every task failing;
      - the Bedrock key and region merge with `.env` like the other keys;
      - `catalog_accepts_images()`, where the two OpenRouter open models are text-only, `claude-3-5-haiku-latest` is unknown, and the rest read images. The catalog's chat entries now carry `images`.
    - **Image flag:** `chat_model_accepts_images` counts only for a default set in Settings. An `.env` default doesn't inherit it, and the catalog wins for curated models.
    - **Moved to T007:** `bedrock` as a valid `MODEL_PROVIDER` waits for the factory's Bedrock branch. Accepting it now would let a task select a provider nothing can build.
    - **Tests:** 8 in `test_task_models.py`. They build `Settings` with `_env_file=None`, so the developer's real `.env` keys can't leak into them.
    - **Mutation checks:** 6 rules, all caught: overrides ignored, the Settings key ignored, an `.env` default inheriting the flag, the flag beating the catalog, unknown tasks kept, and text-only models ignored.
    - **Migration on a throwaway database** (in a throwaway api container, since host port 5432 reaches a different local Postgres): upgrade, downgrade and upgrade again all succeeded. `alembic check` found no difference between models and migration, and a second active index was refused. The database was then dropped. The real database is still at `0015`.

## Bedrock connection and model list (User Story 1)

- [ ] T004 `app/providers/bedrock_catalog.py` (FR-002, FR-003): build chat and embedding entries from `list_foundation_models`, `list_inference_profiles` (paginated) and `get_foundation_model_availability`.
  - **Filtering:**
    - text-output models are chat;
    - embedding-output models are embedding;
    - image-, video- and speech-only models are excluded;
    - models that are only `PROVISIONED` are excluded.
  - **Listing:** a model with only `INFERENCE_PROFILE` is listed under each system profile that contains it. Each entry carries `accepts_images`, `legacy`, `available` and `reason`.
  - **Availability:** `unknown` when the availability call is refused.
  - **Cache:** 10 minutes, keyed by region and a hash of the key, with a refresh bypass.
  - **Error reasons:** `key_refused`, `key_expired`, `region_unsupported` and `network`.
  - **Tests** with botocore `Stubber` on recorded shapes, in `test_bedrock_catalog.py`.
- [ ] T005 Settings API (FR-001, FR-003, FR-013):
  - **Read and write:** `bedrock_api_key` (masked on read, and replace or clear as for the other keys) and `bedrock_region`.
  - **Provider readiness:** `providers_ready`.
  - **Model list:** `GET /settings/providers/bedrock/models[?refresh=1]`, which never writes settings.
  - **Contract tests:**
    - the key is never returned in full;
    - each error reason gives its status and message;
    - a failed listing leaves the saved choices untouched.
- [ ] T006 Live check with the researcher's Bedrock key, entered by them in Settings. These calls are free (list calls only, no model calls).
  - **Calls:** `ListFoundationModels`, `ListInferenceProfiles` and `GetFoundationModelAvailability` for one model, in their region.
  - **Record:** which of the three the API key is allowed. Then record redacted response shapes into `tests/fixtures/bedrock/`, re-running T004's tests against them.
  - **If listing is refused:** stop and agree on the fallback (curated list plus custom IDs) before T010.

## Per-task models and Bedrock calls (User Stories 2 and 3)

- [ ] T007 Factories (FR-005, FR-006):
  - **Chat:** `get_chat_model(task)` is cached per task and cleared on refresh. Its Bedrock branch is `ChatBedrockConverse` with `api_key`, the region, and adaptive retries (4 attempts).
  - **Embeddings:** the `get_embeddings` Bedrock branch is `BedrockEmbeddings` with a client from `create_aws_client`.
  - **Agents** pass their task: explainer `chat`, article_writer `writing`, article_evaluator `evaluate`, note_extender `extend`.
  - **Tests:**
    - each task builds the model chosen for it, with the right class and arguments;
    - a settings change reaches the next call;
    - the worker's refresh picks up a new key.
- [ ] T008 Failures (FR-012, FR-013):
  - **`describe_failure(exc, task, choice)`** in `app/providers/errors.py` maps throttling after retries, access denied, a model not in the region, no on-demand support, refused or expired keys, and missing structured output. The message names the task, the provider and the model.
  - **`redact()`** removes every configured key's value from the message.
  - **Agents:** the five `except` blocks use it.
  - **Tests** in `test_provider_errors.py`: each mapping, plus a key planted in an exception's message never appearing in the result or in the route's response.
- [ ] T009 Settings API for tasks (FR-004, FR-007, FR-008):
  - **Read:** `tasks` (the resolved choice, and whether the task follows the default) and `default_accepts_images`.
  - **Write:** `PUT tasks`, where a task set to `null` follows the default. It returns 422 `provider_not_ready` for a provider without a key.
  - **Test:** `POST /settings/providers/test` for a saved task or an unsaved choice, using one minimal structured request through the factory.
  - **Contract tests:**
    - a pre-feature row reads every task as following the default;
    - overrides round-trip;
    - Test reports success and the `describe_failure` text, using a stub model, with no live call.
- [ ] T010 Settings UI: Connections and Models (User Stories 1 and 2). Use the `impeccable` workflow (read the Settings page first, then a batched screenshot round).
  - **`ConnectionsSection`:**
    - Bedrock key and region select, with a status line: connected with counts, or the specific error;
    - Refresh;
    - the other providers' keys as today.
  - **`ModelsSection`:** a Default row and four task rows, each with "Follow default" or a provider and a model, and a Test button. Providers that aren't ready are disabled with a note.
  - **`ModelPicker`:**
    - a searchable Bedrock list grouped by model provider;
    - Images and Legacy badges;
    - unavailable models disabled, with their reason;
    - Custom ID;
    - a saved choice the region no longer lists is flagged.
  - **Playwright** (mocked API) in `settings-bedrock.spec.ts` and `settings-tasks.spec.ts`:
    - connecting, a wrong key, and a region change;
    - picking a profile ID;
    - unavailable models can't be chosen;
    - overrides save and clear;
    - Test success and failure;
    - existing settings untouched.
- [ ] T011 Chat image warning (scenario 2.4): with the Chat task's `accepts_images` false, attaching a figure shows a warning before sending, naming the model and linking to Settings. There's no warning when it's true or unknown. Tested in Playwright.

## Embedding indexes (User Story 4)

- [ ] T012 Index bookkeeping (FR-010, FR-011):
  - **`app/search/indexes.py`:** the active index; adopting `document_chunks` as the current model's index on first use (with rows for every document that has chunks, and nothing re-embedded); collection naming; per-model cut-offs.
  - **Writing and reading:** ingestion writes to the active index and any building one. Retrieval and meaning search read the active index and its cut-off. Deleting a paper removes its points from every collection.
  - **Tests** (unit and integration, against the test Qdrant):
    - adoption is idempotent;
    - a paper ingested during a build lands in both indexes;
    - search uses the active index's cut-off;
    - delete clears every collection.
- [ ] T013 Rebuild job and endpoints (FR-009, FR-010, FR-011):
  - **arq `rebuild_embedding_index`:** per-document progress, resume, cancel, failure (the previous index stays active), and one-transaction activation that writes the embedding fields and refreshes the runtime.
  - **Endpoints:** `GET /settings/embeddings` (with counts), `POST /settings/embeddings/switch` (instant when nothing needs indexing, or when switching back to an index that's current) and `POST /settings/embeddings/resume`.
  - **Guard:** a `PUT` that changes the embedding model with papers indexed returns 409 `reindex_required`.
  - **Tests** in `test_embedding_rebuild.py`, using a stub embeddings model and the test Qdrant:
    - a full build;
    - a failure after two papers, then resume, which skips them;
    - cancelling by switching again;
    - an instant switch back;
    - an instant switch with no papers;
    - Search answering from the old index throughout.
- [ ] T014 Embeddings UI:
  - **Confirmation dialog:** paper and passage counts, and "billed by the provider".
  - **Progress bar:** polled while a build runs.
  - **On failure:** the reason, how far it got, and a Resume button.
  - **Instant switch back:** no dialog when no re-indexing is needed.
  - **Playwright** in `settings-embeddings.spec.ts`.

## Verification

- [ ] T015 Live, with the researcher's key. Ask first: model and embedding calls are billed, though small.
  - **Every task on a Bedrock model:** Chat with and without a figure, Generate, Evaluate, and Extend in the notes and the article. Also one task on a different provider at the same time.
  - **An embedding switch:** to a Bedrock model, on a throwaway database with one paper, from a temporary working directory (nothing reaches `apps/api/data`). Then calibrate that model's similarity cut-off with the spec 010 method.
  - **Full suites:** backend, e2e and `tsc`.
