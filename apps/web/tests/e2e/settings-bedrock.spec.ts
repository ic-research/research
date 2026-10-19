import { expect, test, type Page } from "@playwright/test";

import { BEDROCK_MODELS, SUBSCRIBE_NOTE, mockSettings, settings } from "./settingsMocks";

// Connecting Bedrock and choosing from the account's models
// (specs/013-bedrock-models, User Story 1). The API is mocked.

const keys = (page: Page) => page.getByRole("region", { name: "Keys" });
const writingRow = (page: Page) => page.getByRole("heading", { name: "Article writing" }).locator("xpath=../..");

async function chooseWritingModel(page: Page) {
  await writingRow(page).getByRole("button", { name: "Choose a model" }).click();
  await writingRow(page).getByLabel("Article writing provider").selectOption("bedrock");
}

test("a saved key and region connect and list the region's models", async ({ page }) => {
  const sent = await mockSettings(page);
  await page.goto("/settings");

  await expect(keys(page).getByRole("status")).toContainText(
    "Connected · 4 chat and 1 embedding models in ap-south-1",
  );
  expect(sent.listings).toHaveLength(1);
  expect(sent.listings[0]).not.toContain("refresh");
  await expect(keys(page).getByText("ABSK…cccc · environment")).toBeVisible();

  await keys(page).getByRole("button", { name: "Refresh list" }).click();
  await expect.poll(() => sent.listings.length).toBe(2);
  expect(sent.listings[1]).toContain("refresh=true");
});

test("a refused key says so and can be tried again", async ({ page }) => {
  let refused = true;
  const sent = await mockSettings(page, {
    models: () =>
      refused
        ? { status: 422, json: { error: "key_refused", message: "AWS refused this Bedrock API key." } }
        : { status: 200, json: BEDROCK_MODELS },
  });
  await page.goto("/settings");

  await expect(keys(page).getByRole("status")).toContainText("AWS refused this Bedrock API key.");
  // Without a list, a Bedrock model can still be typed.
  await chooseWritingModel(page);
  await expect(writingRow(page).getByLabel("Article writing Bedrock model ID")).toBeVisible();
  await expect(writingRow(page)).toContainText("Connect Bedrock under Keys");

  refused = false;
  await keys(page).getByRole("button", { name: "Try again" }).click();
  await expect(keys(page).getByRole("status")).toContainText("Connected");
  expect(sent.listings.at(-1)).toContain("refresh=true");
});

test("a new region is saved, then its models are listed", async ({ page }) => {
  const sent = await mockSettings(page, {
    onPut: (body, current) => ({ ...current, bedrock_region: (body.bedrock_region as string) ?? current.bedrock_region }),
    models: () => ({ status: 200, json: { ...BEDROCK_MODELS, region: "eu-central-1" } }),
  });
  await page.goto("/settings");
  await expect(keys(page).getByRole("status")).toContainText("Connected");

  await keys(page).getByLabel("Region").selectOption("eu-central-1");
  await expect(keys(page).getByRole("status")).toContainText("Save to connect with this key and region.");

  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => sent.puts.length).toBe(1);
  expect(sent.puts[0].bedrock_region).toBe("eu-central-1");
  // The key isn't sent: nothing was typed.
  expect(sent.puts[0]).not.toHaveProperty("bedrock_api_key");
  await expect(keys(page).getByRole("status")).toContainText("in eu-central-1");
  expect(sent.listings).toHaveLength(2);
});

test("without a key Bedrock can't be chosen until one is typed and a region chosen", async ({ page }) => {
  const sent = await mockSettings(page, {
    initial: settings({
      bedrock_api_key_set: false,
      bedrock_api_key_masked: null,
      bedrock_region: null,
      providers_ready: { openai: true, anthropic: false, openrouter: true, gemini: false, voyage: false, bedrock: false },
    }),
  });
  await page.goto("/settings");

  await expect(keys(page).getByRole("status")).toContainText("Paste a Bedrock API key and choose its region");
  expect(sent.listings).toHaveLength(0);
  await writingRow(page).getByRole("button", { name: "Choose a model" }).click();
  const provider = writingRow(page).getByLabel("Article writing provider");
  await expect(provider.locator("option[value=bedrock]")).toBeDisabled();
  await expect(provider.locator("option[value=bedrock]")).toHaveText("Amazon Bedrock (add a key)");

  await keys(page).getByLabel("Amazon Bedrock").fill("a-new-bedrock-key-0000");
  await keys(page).getByLabel("Region").selectOption("ap-south-1");
  await expect(provider.locator("option[value=bedrock]")).toBeEnabled();
});

test("the picker searches the account's models and saves the ID to call", async ({ page }) => {
  const sent = await mockSettings(page);
  await page.goto("/settings");
  await expect(keys(page).getByRole("status")).toContainText("Connected");
  await chooseWritingModel(page);

  // Switching to Bedrock picks its first usable model.
  const trigger = writingRow(page).getByRole("button", { name: /^Article writing model:/ });
  await expect(trigger).toContainText("Nova Micro · APAC cross-region");

  await trigger.click();
  const search = page.getByRole("combobox", { name: "Search models" });
  await expect(search).toBeFocused();
  const list = page.getByRole("listbox", { name: "Article writing models" });
  await expect(list.getByRole("group")).toHaveCount(3);

  await search.fill("sonnet");
  await expect(list.getByRole("option")).toHaveCount(1);
  await expect(list.getByRole("option").first()).toContainText("Subscribes on first use");
  await page.keyboard.press("Enter");

  await expect(list).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText("Claude Sonnet 5 · Global cross-region");
  // Its note says what the first call does.
  await expect(writingRow(page).getByText(SUBSCRIBE_NOTE)).toBeVisible();

  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => sent.puts.length).toBe(1);
  expect((sent.puts[0].tasks as Record<string, unknown>).writing).toEqual({
    provider: "bedrock",
    model: "global.anthropic.claude-sonnet-5",
    accepts_images: true,
  });
});

test("a model the account can't use shows why and can't be chosen", async ({ page }) => {
  await mockSettings(page);
  await page.goto("/settings");
  await expect(keys(page).getByRole("status")).toContainText("Connected");
  await chooseWritingModel(page);

  const trigger = writingRow(page).getByRole("button", { name: /^Article writing model:/ });
  await trigger.click();
  const option = page.getByRole("option", { name: /DeepSeek V3.2/ });
  await expect(option).toHaveAttribute("aria-disabled", "true");
  await expect(option).toContainText("couldn't subscribe");
  // Playwright won't click an aria-disabled option itself: force it, to see
  // that the page ignores it.
  await option.click({ force: true });
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toContainText("Nova Micro");

  // Arrow keys skip it too.
  await trigger.click();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(trigger).not.toContainText("DeepSeek");
});

test("a custom profile ID can be typed, and an unlisted saved model is flagged", async ({ page }) => {
  const sent = await mockSettings(page, {
    initial: settings({
      tasks: {
        ...settings().tasks,
        writing: { provider: "bedrock", model: "global.meta.retired-model-v1", accepts_images: null, follows_default: false },
      },
    }),
  });
  await page.goto("/settings");
  await expect(keys(page).getByRole("status")).toContainText("Connected");

  await expect(writingRow(page)).toContainText("ap-south-1 doesn’t list this model");
  await writingRow(page).getByRole("button", { name: /^Article writing model:/ }).click();
  await page.getByRole("button", { name: "Enter a model or profile ID instead" }).click();
  await writingRow(page).getByLabel("Article writing Bedrock model ID").fill("arn:aws:bedrock:ap-south-1:123:application-inference-profile/abc");

  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => sent.puts.length).toBe(1);
  expect((sent.puts[0].tasks as Record<string, unknown>).writing).toEqual({
    provider: "bedrock",
    model: "arn:aws:bedrock:ap-south-1:123:application-inference-profile/abc",
    accepts_images: null,
  });
});

test("the list opens upward near the bottom of the window, downward otherwise", async ({ page }) => {
  await mockSettings(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/settings");
  await expect(keys(page).getByRole("status")).toContainText("Connected");
  await chooseWritingModel(page);
  const trigger = writingRow(page).getByRole("button", { name: /^Article writing model:/ });
  const panel = page.getByRole("dialog", { name: "Article writing models" });

  await trigger.evaluate((el) => el.scrollIntoView({ block: "end" }));
  await trigger.click();
  const low = (await trigger.boundingBox())!;
  const up = (await panel.boundingBox())!;
  expect(up.y + up.height).toBeLessThanOrEqual(low.y);
  expect(up.y).toBeGreaterThanOrEqual(0);
  await page.keyboard.press("Escape");

  await trigger.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await trigger.click();
  const high = (await trigger.boundingBox())!;
  const down = (await panel.boundingBox())!;
  expect(down.y).toBeGreaterThanOrEqual(high.y + high.height);
  expect(down.y + down.height).toBeLessThanOrEqual(720);
});
