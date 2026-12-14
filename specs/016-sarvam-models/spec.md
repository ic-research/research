# Feature Specification: Sarvam Token Factory Models

**Feature Branch**: `016-sarvam-models`

**Created**: 2026-12-04

**Status**: Draft

**Input**: User request (2026-12-04): "Add Sarvam Token Factory as an LLM provider". This follows the recommendation earlier that day: the researcher has Sarvam credits, and the platform is heading toward an automated research loop, where cheap open models do the high-volume work (generating and scoring ideas, ensembles of reviewers) and frontier models do the critical reasoning.

## Where things stand

- **Chat providers (spec 013):** Settings offers five: OpenAI, Anthropic, OpenRouter, Gemini and Amazon Bedrock.
  - There's one **default** model, and Chat, Article writing, Evaluate and Extend can each use their own.
  - A provider can be chosen only once its key is set. Keys come from `.env` or are pasted in Settings, where they're shown masked; a value set in Settings wins over `.env`.
  - **Test** beside a task's model runs a tiny request that needs the structured answer the task relies on.
  - Failures name the task, the provider and the model, then the cause, with every key hidden.
- **Sarvam Token Factory:** hosts open models (GLM, DeepSeek, Gemma, Qwen, Kimi and Sarvam's own) on servers in India, behind the same request format OpenAI uses.
- **Checked live on 2026-12-04** with the researcher's key:
  - The key lists 16 models.
  - A plain answer from `glm5.3-flash` took 1.1 s.
  - JSON in a given shape from `glm5.3-flash` took 4.4 s, and matched the shape.
  - `glm5.3` stopped to call an offered tool instead of guessing, in 1.2 s.
  - The models think before answering, and that thinking is billed as output.
  - Asking for more than one answer in a request is refused.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Connect Sarvam (Priority: P1)

The researcher pastes a Sarvam API key in Settings, or has `SARVAM_API_KEY` in `.env`. Sarvam then appears among the chat providers with its models, masked and managed like any other key.

**Why this priority**: Nothing else here works without the key, and this is the step that puts the credits to use.

**Independent Test**: With no Sarvam key, Sarvam is listed but can't be chosen, with a note that its key is missing. Paste the key and save: it shows masked, and Sarvam can be chosen. Clear it: Sarvam can't be chosen again.

**Acceptance Scenarios**:

1. **Given** no Sarvam key anywhere, **When** the researcher opens a model choice, **Then** Sarvam is listed but can't be picked, with a note that its key is missing (as for any other provider).
2. **Given** `SARVAM_API_KEY` in `.env`, **When** Settings opens, **Then** the key shows masked and marked as coming from `.env`, and Sarvam can be picked.
3. **Given** a key pasted in Settings, **When** it's saved, **Then** it wins over `.env`, shows masked, and reaches the next task in both the app and its background worker without a restart. Reset returns to `.env`.
4. **Given** a saved key, **When** Settings or any response shows it, **Then** only the mask appears, never the key.
5. **Given** the Sarvam key is shown, **When** the researcher reads its row, **Then** a note says Sarvam may use what's sent to it to train its models unless training is turned off in the Sarvam account, and where to turn it off.

---

### User Story 2 - Run any task on a Sarvam model (Priority: P1)

The researcher picks a Sarvam model as the default, or for one task. For example, `glm5.3-flash` for Chat and `glm5.3` for Article writing, with Evaluate and Extend left on OpenAI. Each task then works as it does on any other provider.

**Why this priority**: This is the feature. Without it, the key does nothing.

**Independent Test**: Set the default to `glm5.3-flash`, then ask a chat question, generate an article, evaluate it, and extend a passage in the notes and in the article. Each gives the same kind of result as with OpenAI. Set only Article writing to Sarvam: Generate runs on Sarvam, and the other tasks don't.

**Acceptance Scenarios**:

1. **Given** the Sarvam key is set, **When** the researcher opens Sarvam's model list, **Then** it offers the models any Sarvam key can call (`glm5.3-flash`, `glm5.3`, `gemma4`, `sarvam-105b`, `deepseekv4.1-flash-1017`, `qwen38-27b`), each marked for whether it reads images, plus a field for any other model ID.
2. **Given** a Sarvam model on a task, **When** the task runs, **Then** it gives the same kind of result as the other providers: Chat answers with citations, Generate drafts sections, Evaluate reports, and Extend proposes a continuation.
3. **Given** a Sarvam model that reads images on Chat, **When** the researcher attaches a figure, **Then** the model receives it and can answer about it.
4. **Given** a Sarvam model that doesn't read images on Chat, **When** the researcher attaches a figure, **Then** they're warned before sending, as with any text-only model (spec 013).
5. **Given** a Sarvam model on a task, **When** the researcher clicks **Test** beside it, **Then** Settings reports that it works, or shows what went wrong in the words of User Story 3.

---

### User Story 3 - Failures the researcher can act on (Priority: P2)

When a Sarvam request fails, the researcher sees which task, provider and model it concerns, and what to do. This shows where the task already shows errors.

**Why this priority**: Credits run out, pay-as-you-go limits are tight (about 50 requests a minute), and some listed models need access that Sarvam arranges. Without clear messages, these all look like the app being broken.

**Independent Test**: Use a refused key, then a model the key can't call, then an account with no credits. Each failure names the task, Sarvam and the model, and says what to do.

**Acceptance Scenarios**:

1. **Given** a refused key, **When** a task runs, **Then** it says the provider refused the key and to check it in Settings.
2. **Given** an account out of credits, **When** a task runs, **Then** it says the Sarvam account has run out of credits and to add more in the Sarvam dashboard. It doesn't call this a rate limit or a key problem.
3. **Given** the per-minute limit is reached, **When** a task runs, **Then** brief limits are retried first, and if they persist it says the provider is limiting requests, to wait a minute, and that a higher Sarvam plan raises the limit.
4. **Given** a model the key can't call, **When** a task runs, **Then** it says Sarvam hasn't enabled this model for the account: models like DeepSeek V4 Pro and Kimi K3.1 Pro need access arranged with Sarvam's sales team. It suggests choosing a listed model.
5. **Given** any failure, **When** its message is shown, saved with a chat turn, or logged, **Then** the Sarvam key never appears in it.

---

### Edge Cases

- **A custom model ID** the key can't call fails at **Test** or at the first run, with the message from User Story 3, scenario 4. Whether it reads images is unknown, so no warning is given for figures, as with other custom IDs.
- **Models that think before answering:** the thinking counts toward the answer's length limit and the bill. A task's answer must not come back empty or cut short because the thinking used up its length.
- **More than one answer per request:** Sarvam refuses it. No task may depend on getting several answers from one request.
- **Images:** Sarvam's Gemma 4 takes images only when they're sent inside the request, not as links to fetch. Figures must reach every Sarvam model that reads images.
- **A model Sarvam retires:** it stays in the curated list until the list is updated. Tasks on it fail with the "doesn't know this model" message, as for other providers.
- **Prices that change:** the app doesn't show prices, so a change to Sarvam's introductory prices at the end of 2026 changes nothing in the app.
- **Reset to `.env`** clears a Sarvam key set in Settings, like the other keys, and any task set to Sarvam keeps its choice. If no key is left, those tasks fail with the missing-key message until a key is set or the choice changes.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Sarvam MUST be a chat provider wherever a provider can be chosen: the default model and each task's own model.
- **FR-002**: The Sarvam key MUST come from `SARVAM_API_KEY` in `.env` or from Settings, which wins over `.env`. It MUST be stored, masked, cleared and reset exactly like the other providers' keys.
- **FR-003**: Sarvam MUST be choosable only when a key is set.
- **FR-004**: Sarvam MUST offer a curated list of models that any Sarvam key can call (`glm5.3-flash`, `glm5.3`, `gemma4`, `sarvam-105b`, `deepseekv4.1-flash-1017`, `qwen38-27b`), each marked for whether it reads images. A custom model ID MUST also be accepted.
- **FR-005**: Every AI task (Chat with and without figures, Generate, Regenerate, Evaluate, Extend) MUST work on the curated Sarvam models, including the structured answers the tasks need.
- **FR-006**: Figures attached in Chat MUST reach the Sarvam models that read images. The existing warning MUST apply to those that don't.
- **FR-007**: **Test** in Settings MUST work for Sarvam models, as it does for the other providers.
- **FR-008**: Sarvam failures MUST name the task, the provider and the model, and explain the cause in words the researcher can act on: a refused key, no credits left, the per-minute limit, a model not enabled for the account, an unknown model, a timeout, or a network or provider fault. Brief rate limits MUST be retried before they count as a failure.
- **FR-009**: The Sarvam key MUST never appear unmasked in responses, saved chat turns, logs or error messages.
- **FR-010**: Settings MUST note, beside the Sarvam key, that Sarvam may train on what's sent unless training is turned off in the Sarvam account.
- **FR-011**: The existing providers, and settings saved before this feature, MUST keep working unchanged.
- **FR-012**: A task's answer MUST NOT be cut short or left empty because the model's thinking used up its length limit.

### Key Entities

- **Provider connection** (existing): Sarvam's is one key, stored in the existing settings row beside the others.
- **Model choice** (existing): a provider and a model ID, for the default or one task. Sarvam is one more provider it can name.

## Success Criteria *(mandatory)*

- **SC-001**: With a Sarvam key in `.env`, the researcher can move Article writing to a Sarvam model and generate an article in under two minutes, without restarting anything.
- **SC-002**: Every AI task completes on `glm5.3-flash` and on `glm5.3`, giving the same kind of result as with OpenAI. On `glm5.3-flash`, a figure attached in Chat is read.
- **SC-003**: Each failure in User Story 3 shows a message that names Sarvam and the model and says what to do, and none shows the key.
- **SC-004**: Existing setups behave exactly as before: every task stays on the model it was on.

## Assumptions

- The Sarvam key the researcher added on 2026-12-04 is the one used for the live checks. Those checks spend a few rupees at most, and the researcher has agreed to that.
- The researcher turns off training on their content in the Sarvam account before sending unpublished work. The app says so (FR-010), but can't check it.
- The curated list is the six serverless models above. DeepSeek V4 Pro, Kimi K3.1 Pro and the MiMo and Kimi K3 models the key also lists aren't curated: they need access arranged with Sarvam, or aren't documented. They can still be entered as custom IDs.
- Brief rate-limit retries use the same small number of attempts the other providers use. Lifting the limits themselves (a higher Sarvam plan) is the researcher's choice, outside the app.

## Out of Scope

- **Sarvam's other services:** speech, translation, document OCR (Sarvam Vision), voice agents, and its decision, scoring (Prism) and embedding (EmbeddingGemma 2) models. They're separate features.
- **Embeddings:** these stay on OpenAI.
- **A live model list from the account** like Bedrock's. Sarvam keeps a curated list plus custom IDs, as OpenAI, Anthropic, OpenRouter and Gemini do.
- **Controls for how much a model thinks, and cost tracking:** prices, budgets and per-task token counts.
- **The research loop itself:** idea generation, scoring and reviewer ensembles come in later specs. This spec only makes Sarvam's models available to them.

## Relation to Earlier Specs

- **001 (Principle III):** vendor SDKs are still chosen in one place, and Sarvam is one more provider behind it.
- **013:** per-task choice, Test, the image warning and the failure messages apply to Sarvam unchanged. This spec adds Sarvam's own causes: no credits, and models not enabled for the account.
- **002 / 010:** indexing and search are unaffected: embeddings stay where they are.
