import { expect, test, type Page } from "@playwright/test";

import { mockSettings, settings } from "./settingsMocks";

// Sarvam's key, its note on training, and choosing a Sarvam model
// (specs/016-sarvam-models, User Stories 1 and 2). The API is mocked.

const keys = (page: Page) => page.getByRole("region", { name: "Keys" });
const writingRow = (page: Page) =>
  page.getByRole("heading", { name: "Article writing" }).locator("xpath=../..");
const NOTE =
  "Sarvam may train its models on what’s sent to it. Turn that off in your Sarvam account settings before sending unpublished work.";

function withSarvam(source: "env" | "user") {
  const base = settings();
  return settings({
    sarvam_api_key_set: true,
    sarvam_api_key_masked: "sk_e…abcd",
    providers_ready: { ...base.providers_ready, sarvam: true },
    sources: { ...base.sources, sarvam_api_key: source },
  });
}

test("without a key, Sarvam is listed but can't be chosen", async ({ page }) => {
  await mockSettings(page);
  await page.goto("/settings");

  const sarvamKey = keys(page).getByLabel("Sarvam");
  await expect(sarvamKey).toHaveAttribute("type", "password");
  await expect(keys(page).getByText("Not set")).toHaveCount(3);
  // The note is tied to the field, so a screen reader reads it with it.
  await expect(sarvamKey).toHaveAccessibleDescription(NOTE);

  await writingRow(page).getByRole("button", { name: "Choose a model" }).click();
  const option = writingRow(page)
    .getByLabel("Article writing provider")
    .locator("option[value=sarvam]");
  await expect(option).toHaveText("Sarvam (add a key)");
  await expect(option).toBeDisabled();
});

test("a key from the environment shows masked and Sarvam can be chosen", async ({ page }) => {
  const sent = await mockSettings(page, {
    initial: withSarvam("env"),
    onPut: (body, current) => ({
      ...current,
      tasks: {
        ...current.tasks,
        writing: {
          provider: "sarvam",
          model: "glm5.3",
          accepts_images: false,
          follows_default: false,
        },
      },
    }),
  });
  await page.goto("/settings");
  await expect(keys(page).getByText("sk_e…abcd · environment")).toBeVisible();
  // A key from the environment can't be cleared here.
  await expect(keys(page).getByRole("button", { name: "Clear saved key" })).toHaveCount(0);

  await writingRow(page).getByRole("button", { name: "Choose a model" }).click();
  await writingRow(page).getByLabel("Article writing provider").selectOption("sarvam");
  // A provider switch starts from its first listed model.
  await expect(writingRow(page).getByLabel("Article writing model")).toHaveValue("glm5.3-flash");
  await writingRow(page).getByLabel("Article writing model").selectOption("glm5.3");
  await page.getByRole("button", { name: "Save" }).click();

  await expect.poll(() => sent.puts.length).toBe(1);
  expect(sent.puts[0].tasks).toMatchObject({
    writing: { provider: "sarvam", model: "glm5.3", accepts_images: false },
  });
  expect(sent.puts[0]).not.toHaveProperty("sarvam_api_key");
  await expect(page.getByText("Saved.")).toBeVisible();
});

test("a pasted key is sent once, and makes Sarvam choosable before saving", async ({ page }) => {
  const sent = await mockSettings(page, { onPut: () => withSarvam("user") });
  await page.goto("/settings");

  await keys(page).getByLabel("Sarvam").fill("  sk_user_sarvam_key_1234  ");
  await writingRow(page).getByRole("button", { name: "Choose a model" }).click();
  const option = writingRow(page)
    .getByLabel("Article writing provider")
    .locator("option[value=sarvam]");
  await expect(option).toBeEnabled();
  await expect(option).toHaveText("Sarvam");
  await writingRow(page).getByLabel("Article writing provider").selectOption("sarvam");
  await page.getByRole("button", { name: "Save" }).click();

  await expect.poll(() => sent.puts.length).toBe(1);
  expect(sent.puts[0].sarvam_api_key).toBe("sk_user_sarvam_key_1234");
  expect(sent.puts[0]).not.toHaveProperty("openrouter_api_key");
  // The field empties once saved, and the mask shows instead.
  await expect(keys(page).getByLabel("Sarvam")).toHaveValue("");
  await expect(keys(page).getByText("sk_e…abcd · saved")).toBeVisible();
});

test("a saved key can be cleared back to the environment", async ({ page }) => {
  const sent = await mockSettings(page, { initial: withSarvam("user") });
  await page.goto("/settings");

  const sarvamField = keys(page).getByLabel("Sarvam").locator("xpath=..");
  await sarvamField.getByRole("button", { name: "Clear saved key" }).click();
  await expect(sarvamField).toContainText("Will use environment");
  await page.getByRole("button", { name: "Save" }).click();

  await expect.poll(() => sent.puts.length).toBe(1);
  expect(sent.puts[0].sarvam_api_key).toBeNull();
});
