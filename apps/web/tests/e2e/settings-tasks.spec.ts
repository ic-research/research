import { expect, test, type Page } from "@playwright/test";

import { mockSettings, settings } from "./settingsMocks";

// A model per task, Test, and existing settings kept
// (specs/013-bedrock-models, User Story 2). The API is mocked.

const row = (page: Page, title: string) =>
  page.getByRole("region", { name: "Models" }).getByRole("heading", { name: title, exact: true }).locator("xpath=../..");

const WRITING = { provider: "bedrock", model: "global.anthropic.claude-sonnet-5", accepts_images: true, follows_default: false };

test("tasks follow the default until given their own model", async ({ page }) => {
  await mockSettings(page, { initial: settings({ tasks: { ...settings().tasks, writing: WRITING } }) });
  await page.goto("/settings");

  for (const title of ["Chat", "Evaluate", "Extend"]) {
    await expect(row(page, title)).toContainText("Uses the default · OpenAI · gpt-4.1");
  }
  await expect(row(page, "Article writing").getByRole("button", { name: /^Article writing model:/ })).toContainText(
    "Claude Sonnet 5",
  );
  await expect(row(page, "Article writing").getByRole("button", { name: "Use default" })).toBeVisible();
});

test("saving without changes keeps every setting as it was", async ({ page }) => {
  const sent = await mockSettings(page, { initial: settings({ tasks: { ...settings().tasks, writing: WRITING } }) });
  await page.goto("/settings");
  await page.getByRole("button", { name: "Save" }).click();

  await expect.poll(() => sent.puts.length).toBe(1);
  const body = sent.puts[0];
  expect(body.chat_provider).toBe("openai");
  expect(body.chat_model_name).toBe("gpt-4.1");
  expect(body.tasks).toEqual({
    chat: null,
    writing: { provider: "bedrock", model: "global.anthropic.claude-sonnet-5", accepts_images: true },
    evaluate: null,
    extend: null,
  });
  // Keys and the region aren't touched.
  for (const field of ["openai_api_key", "anthropic_api_key", "openrouter_api_key", "gemini_api_key", "bedrock_api_key", "bedrock_region"]) {
    expect(body).not.toHaveProperty(field);
  }
  await expect(page.getByText("Saved.")).toBeVisible();
});

test("a task gets its own model, and Use default gives it back", async ({ page }) => {
  const sent = await mockSettings(page, { initial: settings({ tasks: { ...settings().tasks, writing: WRITING } }) });
  await page.goto("/settings");

  await row(page, "Evaluate").getByRole("button", { name: "Choose a model" }).click();
  // It starts from the default's model.
  await expect(row(page, "Evaluate").getByLabel("Evaluate model")).toHaveValue("gpt-4.1");
  await row(page, "Evaluate").getByLabel("Evaluate model").selectOption("gpt-4o-mini");
  await row(page, "Article writing").getByRole("button", { name: "Use default" }).click();
  await expect(row(page, "Article writing")).toContainText("Uses the default");

  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => sent.puts.length).toBe(1);
  expect(sent.puts[0].tasks).toEqual({
    chat: null,
    writing: null,
    evaluate: { provider: "openai", model: "gpt-4o-mini", accepts_images: true },
    extend: null,
  });
});

test("a provider without a key can't be chosen, and a typed key makes it choosable", async ({ page }) => {
  await mockSettings(page);
  await page.goto("/settings");
  await row(page, "Chat").getByRole("button", { name: "Choose a model" }).click();

  const provider = row(page, "Chat").getByLabel("Chat provider");
  await expect(provider.locator("option[value=anthropic]")).toBeDisabled();
  await page.getByRole("region", { name: "Keys" }).getByLabel("Anthropic").fill("sk-ant-new-key-123456");
  await expect(provider.locator("option[value=anthropic]")).toBeEnabled();
  await provider.selectOption("anthropic");
  // Test needs the key saved first.
  await expect(row(page, "Chat").getByRole("button", { name: "Test" })).toBeDisabled();
});

test("Test runs the row's model, saved or not, and says what happened", async ({ page }) => {
  let answer: Record<string, unknown> = { ok: true, provider: "bedrock", model: "x", latency_ms: 840, message: null };
  const sent = await mockSettings(page, {
    initial: settings({ tasks: { ...settings().tasks, writing: WRITING } }),
    test: () => answer,
  });
  await page.goto("/settings");

  const writing = row(page, "Article writing");
  await writing.getByRole("button", { name: "Test" }).click();
  await expect(writing.getByRole("status")).toContainText("Works · answered in 0.8 s");
  expect(sent.tests[0]).toEqual({ task: "writing", provider: "bedrock", model: "global.anthropic.claude-sonnet-5" });

  // Another model hasn't been tested: the result goes.
  await writing.getByLabel("Article writing provider").selectOption("openai");
  await expect(writing.getByText(/Works · answered/)).toHaveCount(0);

  answer = {
    ok: false,
    provider: "openai",
    model: "gpt-4o",
    latency_ms: null,
    message: "Article writing (OpenAI · gpt-4o): the provider is limiting requests right now.",
  };
  await writing.getByRole("button", { name: "Test" }).click();
  await expect(writing.getByRole("status")).toContainText("the provider is limiting requests right now.");
  expect(sent.tests[1]).toEqual({ task: "writing", provider: "openai", model: "gpt-4o" });

  // The default row tests the default.
  await row(page, "Default").getByRole("button", { name: "Test" }).click();
  await expect.poll(() => sent.tests.length).toBe(3);
  expect(sent.tests[2]).toEqual({ task: "default", provider: "openai", model: "gpt-4.1" });
});

test("a Chat model that can't read images is pointed out", async ({ page }) => {
  await mockSettings(page);
  await page.goto("/settings");
  const chat = row(page, "Chat");
  await expect(chat.getByText(/can’t read images/)).toHaveCount(0);

  await chat.getByRole("button", { name: "Choose a model" }).click();
  await chat.getByLabel("Chat provider").selectOption("openrouter");
  await chat.getByLabel("Chat model").selectOption("deepseek/deepseek-chat");
  await expect(chat.getByText(/can’t read images, so figures attached in Chat won’t reach it/)).toBeVisible();
});

test("a refused save shows why", async ({ page }) => {
  await mockSettings(page, {
    onPut: () => {
      throw {
        status: 422,
        json: { error: "provider_not_ready", message: "Gemini has no API key yet. Add one under Keys first." },
      };
    },
  });
  await page.goto("/settings");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.locator("form").getByRole("alert")).toHaveText(
    "Gemini has no API key yet. Add one under Keys first.",
  );
});

test("a task without a model can't be saved", async ({ page }) => {
  const sent = await mockSettings(page);
  await page.goto("/settings");
  await row(page, "Extend").getByRole("button", { name: "Choose a model" }).click();
  await row(page, "Extend").getByLabel("Extend model").selectOption("__custom__");
  await row(page, "Extend").getByLabel("Extend custom model ID").fill("");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.locator("form").getByRole("alert")).toHaveText(
    "Choose a model for Extend, or let it use the default.",
  );
  expect(sent.puts).toHaveLength(0);
});
