import { expect, test, type Page } from "@playwright/test";

import { embeddingIndex, embeddingState, mockSettings, settings } from "./settingsMocks";

// Changing the embedding model safely (specs/013-bedrock-models, User Story 4).
// The API is mocked.

const TITAN = "amazon.titan-embed-text-v2:0";
const retrieval = (page: Page) => page.getByRole("region", { name: "Retrieval" });

const titan = (overrides: Record<string, unknown> = {}) =>
  embeddingIndex({
    id: "index-titan",
    provider: "bedrock",
    model: TITAN,
    status: "building",
    active: false,
    documents_done: 0,
    current: false,
    similarity_cutoff: 0.38,
    ...overrides,
  });

async function chooseTitan(page: Page) {
  await retrieval(page).getByRole("button", { name: "Change model" }).click();
  await retrieval(page).getByLabel("Embedding provider").selectOption("bedrock");
  // Bedrock's first usable embedding model is picked: Titan.
  await expect(retrieval(page).getByRole("button", { name: /^Embedding model:/ })).toContainText(
    "Titan Text Embeddings V2",
  );
}

test("the model in use and what it indexes", async ({ page }) => {
  await mockSettings(page);
  await page.goto("/settings");
  await expect(retrieval(page)).toContainText("In use · OpenAI · text-embedding-3-large");
  await expect(retrieval(page)).toContainText("3 papers · 6 passages indexed");
});

test("a new model is confirmed, built with progress, then takes over", async ({ page }) => {
  const building = (done: number) =>
    embeddingState({ building: titan({ documents_done: done }), indexes: [embeddingIndex(), titan({ documents_done: done })] });
  const finished = embeddingState({
    active: titan({ status: "ready", active: true, documents_done: 3, current: true }),
    indexes: [embeddingIndex({ active: false }), titan({ status: "ready", active: true, documents_done: 3, current: true })],
  });
  // Before confirming: the old model. After: each poll moves the build on.
  let polls = -1;
  const sent = await mockSettings(page, {
    embeddings: () => (polls < 0 ? embeddingState() : ++polls === 1 ? building(1) : finished),
    onSwitch: (body) =>
      body.confirm
        ? ((polls = 0), { status: 202, json: building(0) })
        : {
            status: 409,
            json: {
              error: "confirm_reindex",
              message:
                "Switching to amazon.titan-embed-text-v2:0 re-indexes 3 papers (6 passages), which the provider bills for. Search and Chat keep using the current model until it's done.",
              papers: 3,
              passages: 6,
            },
          },
  });
  await page.goto("/settings");
  await chooseTitan(page);
  await expect(retrieval(page)).toContainText("You'll be asked to confirm first.");

  await retrieval(page).getByRole("button", { name: "Switch" }).click();
  const confirm = retrieval(page).getByRole("group", { name: "Confirm re-indexing" });
  await expect(confirm).toContainText(
    "Switching to Amazon Bedrock · Titan Text Embeddings V2 re-indexes 3 papers (6 passages), which the provider bills for. Search and Chat keep using OpenAI · text-embedding-3-large until it’s done.",
  );
  expect(sent.switches).toEqual([{ provider: "bedrock", model: TITAN, confirm: false }]);

  // Not now: nothing starts.
  await confirm.getByRole("button", { name: "Not now" }).click();
  await expect(confirm).toHaveCount(0);
  await retrieval(page).getByRole("button", { name: "Switch" }).click();
  await retrieval(page).getByRole("button", { name: "Re-index 3 papers" }).click();
  expect(sent.switches.at(-1)).toEqual({ provider: "bedrock", model: TITAN, confirm: true });

  const progress = retrieval(page).getByRole("progressbar", { name: /Building the Amazon Bedrock · Titan/ });
  await expect(progress).toHaveAttribute("aria-valuenow", "0");
  await expect(retrieval(page)).toContainText("Search and Chat use OpenAI · text-embedding-3-large until it’s done.");
  // It polls: progress moves, then the new model takes over.
  await expect(progress).toHaveAttribute("aria-valuenow", "1", { timeout: 6000 });
  await expect(retrieval(page)).toContainText("1 of 3 papers");
  await expect(retrieval(page).getByRole("status")).toContainText(
    "Re-indexed. Amazon Bedrock · Titan Text Embeddings V2 is now in use.",
    { timeout: 6000 },
  );
  await expect(retrieval(page)).toContainText("In use · Amazon Bedrock · Titan Text Embeddings V2");
  await expect(progress).toHaveCount(0);
});

test("switching back to an index that's still complete is instant", async ({ page }) => {
  const ready = titan({ status: "ready", active: true, documents_done: 3, current: true });
  const large = embeddingIndex({ active: false });
  const sent = await mockSettings(page, {
    embeddings: embeddingState({ active: ready, indexes: [large, ready] }),
    onSwitch: () => ({ status: 200, json: embeddingState({ indexes: [embeddingIndex(), { ...ready, active: false }] }) }),
  });
  await page.goto("/settings");
  await retrieval(page).getByRole("button", { name: "Change model" }).click();
  await retrieval(page).getByLabel("Embedding provider").selectOption("openai");
  await expect(retrieval(page)).toContainText("Its index already holds every paper, so switching is instant.");

  await retrieval(page).getByRole("button", { name: "Switch" }).click();
  await expect(retrieval(page).getByRole("status")).toContainText(
    "OpenAI · text-embedding-3-large is now in use. Nothing needed re-indexing.",
  );
  expect(sent.switches).toEqual([{ provider: "openai", model: "text-embedding-3-large", confirm: false }]);
  await expect(retrieval(page).getByRole("group", { name: "Confirm re-indexing" })).toHaveCount(0);
});

test("the model in use can't be switched to", async ({ page }) => {
  await mockSettings(page);
  await page.goto("/settings");
  await retrieval(page).getByRole("button", { name: "Change model" }).click();
  await expect(retrieval(page)).toContainText("This is the model in use.");
  await expect(retrieval(page).getByRole("button", { name: "Switch" })).toBeDisabled();
  await retrieval(page).getByLabel("Embedding model").selectOption("text-embedding-3-small");
  await expect(retrieval(page).getByRole("button", { name: "Switch" })).toBeEnabled();
});

test("a stopped build says why and resumes", async ({ page }) => {
  const stopped = titan({
    status: "failed",
    documents_done: 2,
    error: "Re-indexing (Bedrock · amazon.titan-embed-text-v2:0): the provider is limiting requests right now.",
  });
  const sent = await mockSettings(page, {
    embeddings: embeddingState({ building: stopped, indexes: [embeddingIndex(), stopped] }),
    onResume: () => ({
      status: 202,
      json: embeddingState({ building: titan({ documents_done: 2 }), indexes: [embeddingIndex(), titan({ documents_done: 2 })] }),
    }),
  });
  await page.goto("/settings");

  await expect(retrieval(page)).toContainText(
    "The Amazon Bedrock · Titan Text Embeddings V2 index stopped at 2 of 3 papers. OpenAI · text-embedding-3-large is still in use.",
  );
  await expect(retrieval(page)).toContainText("the provider is limiting requests right now.");
  await retrieval(page).getByRole("button", { name: "Resume" }).click();
  expect(sent.resumes).toEqual([{ index_id: "index-titan" }]);
  await expect(retrieval(page).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2");
});

test("Stop switches back to the model in use", async ({ page }) => {
  const sent = await mockSettings(page, {
    embeddings: embeddingState({ building: titan({ documents_done: 1 }), indexes: [embeddingIndex(), titan()] }),
    onSwitch: () => ({ status: 200, json: embeddingState() }),
  });
  await page.goto("/settings");
  await retrieval(page).getByRole("button", { name: "Stop" }).click();
  expect(sent.switches).toEqual([{ provider: "openai", model: "text-embedding-3-large", confirm: false }]);
  await expect(retrieval(page).getByRole("progressbar")).toHaveCount(0);
});

test("a provider without a key can't be chosen, and a refused switch says why", async ({ page }) => {
  await mockSettings(page, {
    initial: settings({
      providers_ready: { openai: true, anthropic: false, openrouter: true, gemini: false, voyage: false, bedrock: false },
      bedrock_api_key_set: false,
      bedrock_api_key_masked: null,
      bedrock_region: null,
    }),
    onSwitch: () => ({
      status: 422,
      json: { error: "provider_not_ready", message: "Bedrock isn't set up yet. Add its key under Keys first." },
    }),
  });
  await page.goto("/settings");
  await retrieval(page).getByRole("button", { name: "Change model" }).click();
  const provider = retrieval(page).getByLabel("Embedding provider");
  await expect(provider.locator("option[value=bedrock]")).toBeDisabled();

  await retrieval(page).getByLabel("Embedding model").selectOption("text-embedding-3-small");
  await retrieval(page).getByRole("button", { name: "Switch" }).click();
  await expect(retrieval(page).getByRole("status")).toContainText("Bedrock isn't set up yet.");
});

test("saving the other settings never changes the embedding model", async ({ page }) => {
  const sent = await mockSettings(page);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => sent.puts.length).toBe(1);
  expect(sent.puts[0]).not.toHaveProperty("embedding_provider");
  expect(sent.puts[0]).not.toHaveProperty("embedding_model_name");
});
