import { expect, test } from "@playwright/test";

import {
  DOCUMENT_ID,
  PROJECT_ID,
  mockSampleDocument,
  openSample,
  selectSamplePassage,
  waitForPdfText,
} from "./pdfHelpers";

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

/** The save that actually carries a highlight: not just any highlights PUT. */
function highlightSaved(page: import("@playwright/test").Page, atLeast = 1) {
  return page.waitForResponse(
    (response) =>
      response.url().includes("/highlights") &&
      response.request().method() === "PUT" &&
      (response.request().postDataJSON()?.highlights ?? []).length >= atLeast,
  );
}

test("highlights persist after a page reload", async ({ page }) => {
  await openSample(page);
  await page.getByRole("button", { name: "Highlight", exact: true }).click();
  // Wait for the response to the save carrying the mark, not for any PUT:
  // the old wait could be satisfied by an unrelated save and reload before
  // the mark was stored (flaky under load).
  const saved = highlightSaved(page);
  await selectSamplePassage(page);
  await expect(page.locator("[data-highlight-id]").first()).toBeVisible();
  await saved;
  await page.reload();
  await expect(page.locator("[data-highlight-id]").first()).toBeVisible({ timeout: 15000 });
});

test("opening a paper without highlights saves nothing", async ({ page }) => {
  // The viewer used to save an empty list on every load of a paper with no
  // marks: pointless, and it's what made the reload test above flaky.
  const puts: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/highlights") && request.method() === "PUT") {
      puts.push(request.postData() ?? "");
    }
  });
  await openSample(page);
  await page.waitForTimeout(2000); // well past the 750ms autosave
  expect(puts).toEqual([]);
});

test("a highlight drawn before saved ones finish loading keeps both", async ({ page }) => {
  await mockSampleDocument(page);
  const existing = {
    id: "existing-mark",
    page_number: 1,
    boxes: [{ top: 0.8, left: 0.1, width: 0.3, height: 0.02 }],
    color: "#facc15",
    thickness: 2,
  };
  // Loading the saved highlights is held back until the researcher has drawn
  // a new one (React may request them more than once in development, so
  // every load waits on the gate, not just the first).
  let releaseLoads: () => void = () => undefined;
  const loadsHeld = new Promise<void>((resolve) => {
    releaseLoads = resolve;
  });
  const store = { highlights: [existing] as object[], loadsAnswered: 0 };
  await page.route(`**/api/documents/${DOCUMENT_ID}/highlights`, async (route) => {
    if (route.request().method() === "PUT") {
      store.highlights = route.request().postDataJSON()?.highlights ?? [];
    } else {
      await loadsHeld;
      store.loadsAnswered += 1;
    }
    try {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ highlights: store.highlights }),
      });
    } catch {
      // a held load the page no longer waits for (e.g. after a reload)
    }
  });
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);
  await page.locator(".react-pdf__Page canvas").first().waitFor({ state: "visible", timeout: 15000 });

  await page.getByRole("button", { name: "Highlight", exact: true }).click();
  const saved = highlightSaved(page, 2);
  await selectSamplePassage(page);
  await expect(page.locator("[data-highlight-id]").first()).toBeVisible();
  expect(store.loadsAnswered).toBe(0); // drawn before any saved marks arrived
  releaseLoads();
  await saved;

  expect(store.highlights).toHaveLength(2);
  expect(store.highlights.map((mark) => (mark as { id: string }).id)).toContain("existing-mark");
  await page.reload();
  await expect(page.locator("[data-highlight-id]")).toHaveCount(2, { timeout: 15000 });
});

// Saved highlights that fail to load must never be overwritten: saving stays
// off until a load succeeds, with retries and a "Try again" notice.
const EXISTING_MARK = {
  id: "existing-mark",
  page_number: 1,
  boxes: [{ top: 0.8, left: 0.1, width: 0.3, height: 0.02 }],
  color: "#facc15",
  thickness: 2,
};

/** Highlights endpoint whose loads fail (500) while `store.failing` is set. */
async function flakyHighlights(page: import("@playwright/test").Page) {
  const store = { highlights: [EXISTING_MARK] as object[], failing: true, puts: 0 };
  await page.route(`**/api/documents/${DOCUMENT_ID}/highlights`, async (route) => {
    if (route.request().method() === "PUT") {
      store.puts += 1;
      store.highlights = route.request().postDataJSON()?.highlights ?? [];
    } else if (store.failing) {
      await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ highlights: store.highlights }) });
  });
  return store;
}

async function openAndDraw(page: import("@playwright/test").Page) {
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);
  await page.locator(".react-pdf__Page canvas").first().waitFor({ state: "visible", timeout: 15000 });
  await page.getByRole("button", { name: "Highlight", exact: true }).click();
  await selectSamplePassage(page);
  await expect(page.locator("[data-highlight-id]").first()).toBeVisible();
}

const unavailableNotice = (page: import("@playwright/test").Page) =>
  page.getByRole("status").filter({ hasText: "saved highlights couldn't be loaded" });

test("while saved highlights can't be loaded, new ones aren't saved over them", async ({ page }) => {
  await mockSampleDocument(page);
  const store = await flakyHighlights(page);

  await openAndDraw(page);
  // Retries take ~7s before the notice appears.
  await expect(unavailableNotice(page)).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(1000); // past the 750ms autosave

  expect(store.puts).toBe(0);
  expect(store.highlights).toEqual([EXISTING_MARK]); // untouched
  await expect(page.locator("[data-highlight-id]").first()).toBeVisible(); // the new mark stays on screen
});

test("a load that succeeds on a retry keeps the saved highlights and the new one", async ({ page }) => {
  await mockSampleDocument(page);
  const store = await flakyHighlights(page);

  await openAndDraw(page);
  const saved = highlightSaved(page, 2);
  store.failing = false; // the next automatic retry succeeds
  await saved;

  expect(store.highlights).toHaveLength(2);
  expect(store.highlights.map((mark) => (mark as { id: string }).id)).toContain("existing-mark");
  await expect(unavailableNotice(page)).toHaveCount(0);
});

test("Try again loads the saved highlights and saves the new one", async ({ page }) => {
  await mockSampleDocument(page);
  const store = await flakyHighlights(page);

  await openAndDraw(page);
  await expect(unavailableNotice(page)).toBeVisible({ timeout: 15000 });
  expect(store.puts).toBe(0);

  store.failing = false;
  const saved = highlightSaved(page, 2);
  await unavailableNotice(page).getByRole("button", { name: "Try again" }).click();
  await saved;

  expect(store.highlights).toHaveLength(2);
  await expect(unavailableNotice(page)).toHaveCount(0);
  await expect(page.locator("[data-highlight-id]")).toHaveCount(2);
});
