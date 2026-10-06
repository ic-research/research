import path from "path";
import { expect, test, type Page } from "@playwright/test";

import { DOCUMENT_ID, PROJECT_ID, mockSampleDocument } from "./pdfHelpers";

// specs/011-author-year-citations. T010: citations read in the article's
// style in the editor, while the saved HTML stays `[N]` and changing the
// labels never saves anything. The API is mocked; its formatting is
// covered by the backend tests.
const ARTICLE_ID = "77777777-7777-7777-7777-777777777777";
const REMOVED_ID = "99999999-9999-9999-9999-999999999999";
const MULTIPAGE_PDF = path.join(__dirname, "..", "fixtures", "multipage.pdf");

function marker(number: number, documentId: string, page: number) {
  return `<span class="citation" data-citation="${number}" data-doc="${documentId}" data-page="${page}">[${number}]</span>`;
}

const CONTENT =
  `<p>Attention suffices.${marker(1, DOCUMENT_ID, 3)} Removed sources still read.${marker(2, REMOVED_ID, 2)}</p>`;

function referencesIn(content: string) {
  return [...content.matchAll(/data-citation="(\d+)" data-doc="([^"]+)" data-page="(\d+)"/g)].map((m) => ({
    number: Number(m[1]),
    document_id: m[2],
    page: Number(m[3]),
    snippet: "",
    source_excerpt_id: null,
  }));
}

interface ArticleState {
  style: "numbered" | "author_year";
  names: Record<string, string>;
  content: string;
  /** Every PATCH body the page sent. */
  saves: Record<string, unknown>[];
}

async function mockArticle(page: Page, initial: Partial<ArticleState> = {}) {
  const state: ArticleState = {
    style: "author_year",
    names: { [DOCUMENT_ID]: "Vaswani & Shazeer, 2017" },
    content: CONTENT,
    saves: [],
    ...initial,
  };
  const body = () =>
    JSON.stringify({
      id: ARTICLE_ID,
      title: "Draft",
      content: state.content,
      updated_at: new Date().toISOString(),
      references: referencesIn(state.content),
      citation_style: state.style,
      citation_display: { names: state.names, entries: [] },
      evaluation: null,
      pending_proposal: null,
    });
  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: body() });
  });
  await page.route(`**/api/articles/${ARTICLE_ID}`, async (route) => {
    const sent = route.request().postDataJSON() ?? {};
    state.saves.push(sent);
    if (typeof sent.content === "string") state.content = sent.content;
    await route.fulfill({ status: 200, contentType: "application/json", body: body() });
  });
  return state;
}

/** The 5-page fixture as DOCUMENT_ID, so pages 3 and 4 exist. */
async function mockMultipagePaper(page: Page) {
  await page.route(`**/api/documents/${DOCUMENT_ID}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: DOCUMENT_ID,
        project_id: PROJECT_ID,
        title: "Sample Paper",
        ingestion_status: "ready",
        page_count: 5,
        normalized_content_url: `/api/documents/${DOCUMENT_ID}/file`,
      }),
    });
  });
  await page.route(`**/api/documents/${DOCUMENT_ID}/file`, async (route) => {
    await route.fulfill({ status: 200, contentType: "application/pdf", path: MULTIPAGE_PDF });
  });
}

const citations = (page: Page) => page.getByLabel("article-editor").locator("span.citation");

test("an author-year article reads names in the text, and removed sources say so", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticle(page);

  await page.goto(`/projects/${PROJECT_ID}/write`);

  await expect(citations(page)).toHaveText(["(Vaswani & Shazeer, 2017, p. 3)", "(source removed, p. 2)"]);
  await expect(citations(page).first()).toHaveClass(/citation-author-year/);
  // The marker keeps what the click handler and the saved HTML rely on.
  await expect(citations(page).first()).toHaveAttribute("data-doc", DOCUMENT_ID);
  await expect(citations(page).first()).toHaveAttribute("data-page", "3");
});

test("a numbered article still reads [N]", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticle(page, { style: "numbered" });

  await page.goto(`/projects/${PROJECT_ID}/write`);

  await expect(citations(page)).toHaveText(["[1]", "[2]"]);
  await expect(citations(page).first()).not.toHaveClass(/citation-author-year/);
});

test("showing names never saves, and an edit still saves [N]", async ({ page }) => {
  await mockSampleDocument(page);
  const state = await mockArticle(page);

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await expect(citations(page).first()).toHaveText("(Vaswani & Shazeer, 2017, p. 3)");
  // Well past the 750ms autosave: relabelling isn't an edit.
  await page.waitForTimeout(1500);
  expect(state.saves).toEqual([]);

  await page.getByLabel("article-editor").locator("p").last().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" More.");

  await expect.poll(() => state.saves.length).toBeGreaterThan(0);
  const saved = String(state.saves.at(-1)?.content);
  // Each marker is saved as its number, whatever the editor shows.
  expect(saved).toMatch(new RegExp(`data-doc="${DOCUMENT_ID}" data-page="3"[^>]*>\\[1\\]</span>`));
  expect(saved).toMatch(new RegExp(`data-doc="${REMOVED_ID}" data-page="2"[^>]*>\\[2\\]</span>`));
  expect(saved).not.toContain("Vaswani");
  expect(saved).not.toContain("source removed");
  expect(saved).toContain("More.");
});

test("names returned by a save relabel citations without another edit", async ({ page }) => {
  await mockSampleDocument(page);
  const state = await mockArticle(page);

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await expect(citations(page).first()).toHaveText("(Vaswani & Shazeer, 2017, p. 3)");

  // E.g. a second paper by the same authors was cited: the save's response
  // carries "2017a".
  state.names = { [DOCUMENT_ID]: "Vaswani & Shazeer, 2017a" };
  await page.getByLabel("article-editor").locator("p").last().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" x");

  await expect(citations(page).first()).toHaveText("(Vaswani & Shazeer, 2017a, p. 3)");
  const savesAfterRelabel = state.saves.length;
  await page.waitForTimeout(1500);
  expect(state.saves.length).toBe(savesAfterRelabel);
});

test("a citation inserted by hand reads in author-year style at once", async ({ page }) => {
  await mockSampleDocument(page);
  await mockMultipagePaper(page);
  await mockArticle(page, { content: "<p>A sentence I wrote myself.</p>" });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await page.getByLabel("article-editor").locator("p").last().click();
  await page.keyboard.press("End");
  await page.getByRole("button", { name: "Insert citation" }).click();
  const form = page.getByRole("form", { name: "Insert citation" });
  await expect(form.getByText("of 5")).toBeVisible();
  await form.getByLabel("Page").fill("4");
  await form.getByRole("button", { name: "Insert" }).click();

  await expect(citations(page)).toHaveText(["(Vaswani & Shazeer, 2017, p. 4)"]);
});

test("clicking an author-year citation opens Paper peek at its page", async ({ page }) => {
  await mockSampleDocument(page);
  await mockMultipagePaper(page);
  await mockArticle(page);

  await page.goto(`/projects/${PROJECT_ID}/write`);
  const peek = page.getByRole("button", { name: "Paper peek" });
  await expect(peek).toHaveAttribute("aria-pressed", "false");

  await citations(page).first().click();

  await expect(peek).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Current page")).toHaveValue("3", { timeout: 15000 });
});
