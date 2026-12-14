# Tasks: Sarvam Token Factory Models

- [x] T001 Spec and plan. Checked first, on 2026-12-04:
  - **The key:** valid, and lists 16 models. Every call returned in under 5 s:
    - `glm5.3-flash` answered plainly and returned JSON in a given shape;
    - `glm5.3` called an offered tool.
  - **Error responses (free):** a wrong key, an unknown model, a model not enabled for the account, and `n=2` (table in plan.md).
  - **Code:** no agent sets `n`, figures already go inline as base64, and Test builds through the factory.

## Provider (User Stories 1 to 3)

- [ ] T002 Backend provider (plan decisions 1, 2, 5 and 7):
  - **Migration `0022`:** `provider_settings.sarvam_api_key`.
  - **Threading:** `sarvam_api_key` through config, runtime, schemas and the Settings API.
  - **Catalog:** six curated models with image flags.
  - **Factory:** the `sarvam` branch in `build_chat_model`.
  - **Docs:** `.env.example` and both READMEs.
  - **Checks:**
    - unit tests for the runtime (`.env` and Settings precedence, sources, readiness, Reset) and the factory (base URL, key, retries, the missing-key message);
    - contract tests for read, create, update, clear and Test's not-ready answer;
    - mutation checks;
    - migration 0022 round-tripped on a throwaway database once Docker is up, after 0021 is committed.
  - **Built 2026-12-04, not committed yet.** It waits on Docker for 0022's real-Postgres check, and on 0021 (the empty-category fix) being committed first.
    - **`app/providers/runtime.py`:**
      - `"sarvam"` is in `CHAT_PROVIDERS` and `NO_EMBEDDING_CHAT_PROVIDERS`.
      - The curated list is `glm5.3-flash`, `glm5.3`, `gemma4`, `sarvam-105b`, `deepseekv4.1-flash-1017` and `qwen38-27b`. `glm5.3` and `sarvam-105b` are marked text-only.
      - The catalog entry, labelled "Sarvam", sits between Gemini and Bedrock.
      - `sarvam_api_key` is threaded like `openrouter_api_key`: through `ProviderRuntime`, `_SOURCE_FIELDS`, `env_runtime`, `_env_has`, `merge_runtime` and `providers_ready`.
    - **`app/providers/llm.py`:**
      - `ChatOpenAI(model, api_key, base_url="https://api.sarvam.ai/v2", max_retries=2)`.
      - Without a key, it raises "Sarvam has no API key yet. Add it in Settings."
      - `max_tokens` is left to T004.
    - **Moved here from T003**, so no commit lets the key reach a message: `PROVIDER_LABELS["sarvam"] = "Sarvam"`, which the not-ready message needs, and `redact()` hiding the Sarvam key.
    - **Elsewhere:**
      - `config.py`, the `provider_settings` model, schemas (read, create, update and sources), and `settings.py` (read, create, `_apply_key`, and the invalid-provider message).
      - Migration `0022` (down revision `0021`).
      - `.env.example` (a blank `SARVAM_API_KEY` with the training note), and both READMEs.
    - **Tests:**
      - `tests/unit/test_sarvam_provider.py`: runtime, factory, the missing-key message through `describe_failure`, and redaction.
      - `tests/contract/test_settings_sarvam_api.py` (10 tests): not ready without a key, with the catalog and image flags; a key from `.env` masked; a saved key winning, blank keeping it, null clearing it, Reset; Sarvam as the default (PUT and POST); refused without a key; a custom ID's images unknown; refused for embeddings; Test not ready, then run on a stub.
      - `test_settings_api.py`'s catalog order now includes `sarvam`.
    - **Mutation checks: 16 of 16 caught.** They covered the embeddings exclusion, an image flag, readiness, the merge, `.env` trimming and sources, the base URL, retries, the missing-key check, redaction, the label, the PUT, POST and read fields, and the invalid-provider message.
    - **Results:**
      - suite: 1157 passed;
      - lint: new files clean; `settings.py` has the same 2 findings as at HEAD; `0022` has the same 5 template findings as `0020`.

- [ ] T003 Failure messages (decision 4):
  - **Changes:** `_cause` taking the provider, with `_sarvam_cause` for (the label and redaction moved to T002):
    - no credits (402 or `insufficient_quota_error`);
    - a model not enabled (400 with "Provisioned Throughput");
    - rate limited (429, with the plan note).
  - **Shared causes still apply:** 403 means the key was refused, and 404 an unknown model.
  - **Checks:** unit tests with `openai` exceptions built like the probed responses, and mutation checks.
  - **Built 2026-12-04, not committed yet** (it follows T002).
    - **`_sarvam_cause`** reads the error's status and the body's `code`, then its message:
      - **No credits:** 402, or the `insufficient_quota_error` code. "the Sarvam account has run out of credits. Add credits in the Sarvam dashboard, or choose another provider."
      - **Rate limited:** 429. The shared throttling message, plus "A higher Sarvam plan raises the limit."
      - **Not enabled:** 400 whose message mentions "Provisioned Throughput" or "not enabled for your organisation". "Sarvam hasn't enabled this model for your account. Models such as DeepSeek V4 Pro and Kimi K3.1 Pro need access arranged with Sarvam; choose one of the listed models."
      - **Anything else** falls through to the shared causes.
    - **`describe_failure`** passes the failing provider to `_cause`. Sarvam's causes are read only for Sarvam, so an OpenAI 402 isn't called a Sarvam credit problem.
    - **Tests:** 7 in `test_sarvam_provider.py`, with `openai` errors built like the probed responses:
      - each cause, with the exact message;
      - each sign of "not enabled" read alone, and a 404 that mentions it still read as an unknown model;
      - a 402 with any code;
      - 403 and 404 through the shared causes;
      - another 400 passing on Sarvam's words;
      - no Sarvam cause for another provider.
    - **Mutation checks: 8 of 8 caught.** The first run caught 4. The 402-only and code-only branches, each "not enabled" phrase alone, the 400 guard and the case folding had no test; the tests above were added.
    - **Results:** suite 1164 passed, lint clean.

- [ ] T004 Live check, with the researcher's key. It's billed a few rupees; ask first.
  - **Test** on all six curated models.
  - **On `glm5.3-flash` and `glm5.3`:**
    - Chat, with a figure on `glm5.3-flash`;
    - Generate;
    - Evaluate;
    - Extend, in the notes and in the article.
  - **Decide the output limit (FR-012):** Sarvam's default, whether thinking cuts Generate short, and the name of the parameter Sarvam accepts. Set `max_tokens` if needed.
  - **Messages:** the not-enabled and unknown-model messages, end to end through Test.
  - Run on a throwaway database, collection and queue, from `/tmp`, as in earlier live checks.

## Web (User Story 1)

- [ ] T005 Settings (decision 6), using the `impeccable` workflow:
  - **Changes:**
    - the Sarvam key field, with its training note;
    - types in `lib/api.ts`;
    - mocks;
    - `settings-sarvam.spec.ts`, covering the key from `.env` and from Settings, clearing it, choosing a Sarvam model for one task, the not-ready note, and the Chat image warning on `glm5.3`.
  - **Checks:** tsc, eslint, Playwright, one screenshot round (light and dark, 1440 and 1024 px) and one round of fixes.
  - **Built 2026-12-04, not committed yet** (it follows T003).
    - **`ConnectionsSection.tsx`:**
      - `KeyId` and `LABELS` gain `sarvam`, so Sarvam is the fifth key in the grid.
      - Its note fills the sixth cell, level with the input (`sm:pt-7`), and is the field's `aria-describedby`: "Sarvam may train its models on what's sent to it. Turn that off in your Sarvam account settings before sending unpublished work."
      - `KeyField` takes an optional `describedBy`.
    - **`ProviderSettingsForm.tsx`:** Sarvam is in `KEY_IDS`, `choosable` (a typed key makes it choosable before saving) and `savedKeys`.
    - **`lib/api.ts`:** the read, write and source fields.
    - **Model list and image tags:** these come from the API's catalog, so the picker needed no change.
    - **Tests:**
      - `settings-sarvam.spec.ts` (4): without a key, listed but disabled ("Sarvam (add a key)"), with the note read as the field's description; a key from `.env` masked, choosing `glm5.3` for Article writing, and the save; a pasted key making Sarvam choosable before saving, sent once and trimmed; clearing a saved key.
      - `chat-image-warning.spec.ts` (+2): a warning for `glm5.3`, and none for `glm5.3-flash`.
      - `settingsMocks.ts` gains Sarvam's catalog and fields.
    - **Screenshot round:** the Keys section at 1440 and 1024 px. The page renders its own theme, so both colour-scheme captures came out dark.
      - The note ran to three lines at a 46-character width, so the cap was removed. It now uses its column, and the row grows less.
      - The design detector found nothing.
    - **Mutation checks: 6 of 6 caught.** They covered the description, the label, choosability, `KEY_IDS`, the saved mask and the source.
    - **Results:** tsc and eslint clean; the Settings and Chat-warning e2e tests all pass (34, then 10 after the fix).

## Verification

- [ ] T006 SC-001 in the real app:
  - **What:** with the key in `.env`, set Article writing to `glm5.3`, generate an article, and time it from opening Settings.
  - **First:** the researcher applies migration 0022 to the real database and restarts the api and worker. Ask before doing either.
