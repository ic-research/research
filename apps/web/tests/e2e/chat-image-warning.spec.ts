import { expect, test, type Page } from "@playwright/test";

import { DOCUMENT_ID, PROJECT_ID, mockSampleDocument } from "./pdfHelpers";

// Chat points out a figure its model can't read before it's sent
// (specs/013-bedrock-models, scenario 2.4). The API is mocked.

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function chatOn(page: Page, model: { provider: string; model: string; accepts_images: boolean | null } | "fails") {
  await mockSampleDocument(page);
  await page.route(`**/api/projects/${PROJECT_ID}/chat`, async (route) => {
    await route.fulfill({ json: [] });
  });
  await page.route("**/api/settings/providers", async (route) => {
    if (model === "fails") {
      await route.fulfill({ status: 500, json: { message: "down" } });
      return;
    }
    await route.fulfill({
      json: {
        tasks: { chat: { ...model, follows_default: false } },
        catalog: {
          chat: [
            { id: "openrouter", label: "OpenRouter", models: [] },
            { id: "sarvam", label: "Sarvam", models: [] },
            { id: "bedrock", label: "Amazon Bedrock", models: [], live: true },
          ],
          embedding: [],
        },
      },
    });
  });
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);
}

async function attach(page: Page) {
  await page.getByLabel("Attach image").setInputFiles({ name: "figure.png", mimeType: "image/png", buffer: PNG_1X1 });
  await expect(page.getByRole("img", { name: "Attached excerpt 1" })).toBeVisible();
}

const warning = (page: Page) => page.getByRole("note").filter({ hasText: "can’t read images" });

test("a figure for a model that can't read images is pointed out, naming the model", async ({ page }) => {
  await chatOn(page, { provider: "openrouter", model: "deepseek/deepseek-chat", accepts_images: false });
  await expect(page.getByLabel("chat-input")).toBeVisible();
  await expect(warning(page)).toHaveCount(0);

  await attach(page);
  await expect(warning(page)).toContainText(
    "Chat runs on OpenRouter · deepseek/deepseek-chat, which can’t read images, so the attached figure won’t reach it.",
  );
  await expect(warning(page).getByRole("link", { name: "Choose a Chat model that reads images" })).toHaveAttribute(
    "href",
    "/settings",
  );
  // Still sendable: the question can go without the figure being read.
  await page.getByLabel("chat-input").fill("What is this?");
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();

  await page.getByRole("button", { name: "Remove image 1" }).click();
  await expect(warning(page)).toHaveCount(0);
});

test("no warning for a model that reads images", async ({ page }) => {
  await chatOn(page, { provider: "bedrock", model: "apac.amazon.nova-pro-v1:0", accepts_images: true });
  await attach(page);
  await expect(warning(page)).toHaveCount(0);
});

test("no warning when it isn't known whether the model reads images", async ({ page }) => {
  await chatOn(page, { provider: "bedrock", model: "my-custom-profile", accepts_images: null });
  await attach(page);
  await expect(warning(page)).toHaveCount(0);
});

test("Chat works without the warning when settings can't be read", async ({ page }) => {
  await chatOn(page, "fails");
  await attach(page);
  await expect(warning(page)).toHaveCount(0);
  await page.getByLabel("chat-input").fill("What is this?");
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
});

test("a Sarvam model that can't read images is pointed out too (specs/016)", async ({ page }) => {
  await chatOn(page, { provider: "sarvam", model: "glm5.3", accepts_images: false });
  await attach(page);
  await expect(warning(page)).toContainText(
    "Chat runs on Sarvam · glm5.3, which can’t read images, so the attached figure won’t reach it.",
  );
});

test("a Sarvam model that reads images gets the figure without a warning", async ({ page }) => {
  await chatOn(page, { provider: "sarvam", model: "glm5.3-flash", accepts_images: true });
  await attach(page);
  await expect(warning(page)).toHaveCount(0);
});
