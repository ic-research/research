import { expect, test } from "@playwright/test";

import { openSample, selectSamplePassage, waitForPdfText } from "./pdfHelpers";

test("viewer toolbar exposes search, page, highlight, fullscreen, download, and print", async ({
  page,
}) => {
  await openSample(page);

  await expect(page.getByRole("button", { name: "Search" })).toBeVisible();
  await expect(page.getByLabel("Current page")).toHaveValue("1");
  await expect(page.getByLabel("1 of 1")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Highlight" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Full screen" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Print" })).toBeVisible();

  await page.getByRole("button", { name: "Download" }).hover();
  await expect(page.getByRole("tooltip", { name: "Download" })).toBeVisible();
});

test("search finds text in the rendered paper", async ({ page }) => {
  await openSample(page);
  await waitForPdfText(page);

  await page.getByRole("button", { name: "Search" }).click();
  await page.getByLabel("Find in document").fill("Attention");
  await expect(page.getByText(/^[1-9]\d* of [1-9]\d*$/)).toBeVisible({ timeout: 10000 });
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (CSS.highlights?.get("pdf-find-active")?.size ?? 0) +
          (CSS.highlights?.get("pdf-find")?.size ?? 0) +
          document.querySelectorAll(".pdf-find-hit").length,
      ),
    )
    .toBeGreaterThan(0);
});

test("download saves the original PDF", async ({ page }) => {
  await openSample(page);

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    (async () => {
      await page.getByRole("button", { name: "Download" }).click();
      await page.getByRole("menuitem", { name: "Original PDF" }).click();
    })(),
  ]);
  expect(download.suggestedFilename()).toBe("Sample Paper.pdf");
});

test("download menu offers a highlighted PDF after marking text", async ({ page }) => {
  await openSample(page);
  await page.getByRole("button", { name: "Highlight" }).click();
  await selectSamplePassage(page);

  await page.getByRole("button", { name: "Download" }).click();
  await expect(page.getByRole("menuitem", { name: "Original PDF" })).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "PDF with highlights" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("Sample Paper-highlighted.pdf");
});

test("highlighting the same passage twice does not stack", async ({ page }) => {
  await openSample(page);
  await page.getByRole("button", { name: "Highlight" }).click();
  await selectSamplePassage(page);
  const first = await page.locator("[data-highlight-id]").count();
  expect(first).toBeGreaterThan(0);
  await selectSamplePassage(page);
  await expect(page.locator("[data-highlight-id]")).toHaveCount(first);
});

test("clicking a highlight shows a delete control", async ({ page }) => {
  await openSample(page);
  await page.getByRole("button", { name: "Highlight" }).click();
  await selectSamplePassage(page);
  const box = page.locator("[data-highlight-id]").first();
  await expect(box).toBeVisible();
  const rect = await box.boundingBox();
  expect(rect).toBeTruthy();
  await page.mouse.click(rect!.x + rect!.width / 2, rect!.y + rect!.height / 2);
  await expect(page.getByRole("button", { name: "Delete highlight" })).toBeVisible();
  await page.getByRole("button", { name: "Delete highlight" }).click();
  await expect(page.locator("[data-highlight-id]")).toHaveCount(0);
});

test("highlight tool shows a color palette", async ({ page }) => {
  await openSample(page);
  await page.getByRole("button", { name: "Highlight" }).click();
  await expect(page.getByRole("radio", { name: "Teal" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Yellow" })).toBeVisible();
  await expect(page.getByLabel("Highlight thickness")).toBeVisible();
  await expect(page.getByText("Show all")).toBeVisible();
});

test("search and highlight dropdowns close without keeping a second toolbar row", async ({
  page,
}) => {
  await openSample(page);
  await waitForPdfText(page);

  const pdf = page.locator(".react-pdf__Page").first();
  await expect(pdf).toBeVisible();
  const paperTop = async () => (await pdf.boundingBox())?.y ?? 0;
  const resting = await paperTop();

  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByLabel("Find in document")).toBeVisible();
  expect(await paperTop()).toBeCloseTo(resting, 0);

  await page.getByRole("button", { name: "Reload" }).click();
  await expect(page.getByLabel("Find in document")).toHaveCount(0);

  await page.getByRole("button", { name: "Highlight" }).click();
  await expect(page.getByRole("radio", { name: "Teal" })).toBeVisible();
  expect(await paperTop()).toBeCloseTo(resting, 0);

  const box = await pdf.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.click(box!.x + 48, box!.y + Math.min(220, box!.height * 0.4));
  await expect(page.getByRole("radio", { name: "Teal" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Highlight" })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("tab", { name: "Chat" }).click();
  await expect(page.getByRole("button", { name: "Highlight" })).toHaveAttribute("aria-pressed", "false");
});

test("search, highlight, and download are exclusive", async ({ page }) => {
  await openSample(page);

  await page.getByRole("button", { name: "Highlight" }).click();
  await expect(page.getByRole("radio", { name: "Teal" })).toBeVisible();

  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByLabel("Find in document")).toBeVisible();
  await expect(page.getByRole("radio", { name: "Teal" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Highlight" })).toHaveAttribute("aria-pressed", "false");

  await page.getByRole("button", { name: "Highlight" }).click();
  await expect(page.getByRole("radio", { name: "Teal" })).toBeVisible();
  await expect(page.getByLabel("Find in document")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Search" })).toHaveAttribute("aria-pressed", "false");

  await page.getByRole("button", { name: "Download" }).click();
  await expect(page.getByRole("menuitem", { name: "Original PDF" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Teal" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Highlight" })).toHaveAttribute("aria-pressed", "false");

  await page.getByRole("button", { name: "Highlight" }).click();
  await expect(page.getByRole("radio", { name: "Teal" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Original PDF" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download" })).toHaveAttribute("aria-pressed", "false");
});

test("highlight tool stays on after marking so you can continue", async ({ page }) => {
  await openSample(page);
  await page.getByRole("button", { name: "Highlight" }).click();
  await selectSamplePassage(page);
  await expect(page.locator("[data-highlight-id]").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Highlight" })).toHaveAttribute("aria-pressed", "true");
});

test("highlight tool uses a marker cursor and does not offer Add to chat", async ({ page }) => {
  await openSample(page);
  await page.getByRole("button", { name: "Highlight", exact: true }).click();
  const pane = page.locator("[data-page-pane]");
  await expect(pane).toHaveClass(/pdf-highlighter-mode/);
  await expect
    .poll(async () => pane.evaluate((el) => getComputedStyle(el).cursor))
    .toMatch(/url\(/);

  await selectSamplePassage(page);
  await expect(page.locator("[data-highlight-id]").first()).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Add to chat" })).toHaveCount(0);
});

test("highlighter palette color does not tint a normal text selection", async ({ page }) => {
  await openSample(page);
  await page.getByRole("button", { name: "Highlight", exact: true }).click();
  await page.getByRole("radio", { name: "Yellow" }).click();
  await selectSamplePassage(page, { mouseup: false });
  const marker = page.locator("[data-selection-preview='marker']").first();
  await expect(marker).toBeVisible();
  await expect
    .poll(async () => marker.evaluate((el) => getComputedStyle(el).backgroundColor))
    .toMatch(/250,\s*204,\s*21/);

  await page.getByRole("tab", { name: "Chat" }).click();
  await expect(page.getByRole("button", { name: "Highlight", exact: true })).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  await selectSamplePassage(page);
  await expect(page.getByRole("menuitem", { name: "Add to chat" })).toBeVisible();
  const textWash = page.locator("[data-selection-preview='text']").first();
  await expect(textWash).toBeVisible();
  const color = await textWash.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(color).not.toMatch(/250,\s*204,\s*21/);
});

test("highlights persist after a page reload", async ({ page }) => {
  await openSample(page);
  await page.getByRole("button", { name: "Highlight", exact: true }).click();
  const saved = page.waitForRequest(
    (request) => request.url().includes("/highlights") && request.method() === "PUT",
  );
  await selectSamplePassage(page);
  await expect(page.locator("[data-highlight-id]").first()).toBeVisible();
  await saved;
  await page.reload();
  await expect(page.locator("[data-highlight-id]").first()).toBeVisible({ timeout: 15000 });
});
