import path from "path";
import { expect, test, type Page } from "@playwright/test";

import { DOCUMENT_ID, FIXTURE_PDF, PROJECT_ID, mockSampleDocument } from "./pdfHelpers";

// specs/012-merged-citations, T006: adjacent citations read as one group in
// the editor, each visible part opens the paper and page it shows, groups
// follow edits at once, and the saved article keeps every marker as written.
// The API is mocked; grouping itself is covered by the golden cases.
const ARTICLE_ID = "77777777-7777-7777-7777-777777777777";
const NG = "33333333-3333-3333-3333-333333333333";
const MULTIPAGE_PDF = path.join(__dirname, "..", "fixtures", "multipage.pdf");
const NAMES = { [DOCUMENT_ID]: "Vaswani & Shazeer, 2017", [NG]: "Ng, 2019" };

function marker(number: number, documentId: string, page: number) {
  return `<span class="citation" data-citation="${number}" data-doc="${documentId}" data-page="${page}">[${number}]</span>`;
}

interface State {
  /** Paper ids in the References order the API sends. */
  order: string[];
  style: "numbered" | "author_year";
  content: string;
  saves: Record<string, unknown>[];
}

/** Two papers in one project: "Sample Paper" (5 pages, DOCUMENT_ID) and
 * "Second Paper" (1 page, NG); References order puts Ng first. */
async function mockProject(page: Page, initial: Partial<State>) {
  await mockSampleDocument(page, NG);
  await mockSampleDocument(page);
  const summary = (id: string, title: string) => ({
    id,
    project_id: PROJECT_ID,
    title,
    ingestion_status: "ready",
    last_opened_at: null,
  });
  await page.route(`**/api/projects/${PROJECT_ID}`, async (route) => {
    await route.fulfill({
      json: {
        id: PROJECT_ID,
        title: "Sample project",
        created_at: new Date().toISOString(),
        last_opened_at: null,
        documents: [summary(DOCUMENT_ID, "Sample Paper"), summary(NG, "Second Paper")],
      },
    });
  });
  for (const [id, title, pages, file] of [
    [DOCUMENT_ID, "Sample Paper", 5, MULTIPAGE_PDF],
    [NG, "Second Paper", 1, FIXTURE_PDF],
  ] as const) {
    await page.route(`**/api/documents/${id}`, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      await route.fulfill({
        json: { ...summary(id, title), page_count: pages, normalized_content_url: `/api/documents/${id}/file` },
      });
    });
    await page.route(`**/api/documents/${id}/file`, async (route) => {
      await route.fulfill({ status: 200, contentType: "application/pdf", path: file });
    });
  }

  const state: State = { order: [NG, DOCUMENT_ID], style: "author_year", content: "", saves: [], ...initial };
  const body = () => ({
    id: ARTICLE_ID,
    title: "Draft",
    content: state.content,
    updated_at: new Date().toISOString(),
    references: [],
    citation_style: state.style,
    citation_display: {
      names: NAMES,
      entries: state.order.map((id) => ({
        key: id,
        label: null,
        text: `${NAMES[id as keyof typeof NAMES]}.`,
        link: null,
        page: null,
        document_id: id,
        missing_details: false,
        removed: false,
      })),
    },
    evaluation: null,
    pending_proposal: null,
  });
  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    await route.fulfill({ json: body() });
  });
  await page.route(`**/api/articles/${ARTICLE_ID}`, async (route) => {
    const sent = route.request().postDataJSON() ?? {};
    state.saves.push(sent);
    if (sent.citation_style) state.style = sent.citation_style;
    if (typeof sent.content === "string") state.content = sent.content;
    await route.fulfill({ json: body() });
  });
  return state;
}

const editor = (page: Page) => page.getByLabel("article-editor");
const paragraph = (page: Page, n = 0) => editor(page).locator("p").nth(n);
/** What a reader sees: the hidden gaps and parts stay in the document (so
 * in textContent) but not on screen, so compare the rendered text. */
const reads = (page: Page, text: string, n = 0) =>
  expect(paragraph(page, n)).toHaveText(text, { useInnerText: true });
const peekTitle = (page: Page) => page.getByRole("region", { name: "Paper peek" }).getByRole("heading");

test("adjacent author-year citations read as one parenthesis in References order", async ({ page }) => {
  await mockProject(page, {
    content: `<p>Written Vaswani first.${marker(1, DOCUMENT_ID, 3)}${marker(2, NG, 1)} Then pages.${marker(3, DOCUMENT_ID, 4)} ${marker(4, DOCUMENT_ID, 2)} End.</p>`,
  });

  await page.goto(`/projects/${PROJECT_ID}/write`);

  await reads(page, "Written Vaswani first.(Ng, 2019, p. 1; Vaswani & Shazeer, 2017, p. 3) Then pages.(Vaswani & Shazeer, 2017, pp. 2, 4) End.");
});

test("groups follow the References order the API sends, not name order", async ({ page }) => {
  // E.g. the API orders Vaswani's 2016 paper before Ng's: the editor follows.
  await mockProject(page, {
    order: [DOCUMENT_ID, NG],
    content: `<p>Claim.${marker(1, NG, 1)}${marker(2, DOCUMENT_ID, 3)}</p>`,
  });

  await page.goto(`/projects/${PROJECT_ID}/write`);

  await reads(page, "Claim.(Vaswani & Shazeer, 2017, p. 3; Ng, 2019, p. 1)");
});

test("adjacent numbered citations read as one bracket, with ranges", async ({ page }) => {
  await mockProject(page, {
    style: "numbered",
    content:
      `<p>Two.${marker(2, NG, 1)}${marker(1, DOCUMENT_ID, 3)}` +
      ` Many.${marker(3, DOCUMENT_ID, 1)}${marker(4, DOCUMENT_ID, 2)}${marker(5, DOCUMENT_ID, 4)}${marker(7, NG, 1)}</p>`,
  });

  await page.goto(`/projects/${PROJECT_ID}/write`);

  await reads(page, "Two.[1, 2] Many.[3–5, 7]");
});

test("each visible part of a reordered group opens the paper and page it shows", async ({ page }) => {
  await mockProject(page, { content: `<p>Claim.${marker(1, DOCUMENT_ID, 3)}${marker(2, NG, 1)}</p>` });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  const parts = editor(page).locator("span.citation");
  // Written Vaswani then Ng; shown Ng then Vaswani.
  await expect(parts).toHaveText(["(Ng, 2019, p. 1", "; Vaswani & Shazeer, 2017, p. 3)"]);

  await parts.nth(0).click();
  await expect(peekTitle(page)).toHaveText("Second Paper", { timeout: 15_000 });
  await expect(page.getByLabel("Current page")).toHaveValue("1", { timeout: 15_000 });

  await parts.nth(1).click();
  await expect(peekTitle(page)).toHaveText("Sample Paper", { timeout: 15_000 });
  await expect(page.getByLabel("Current page")).toHaveValue("3", { timeout: 15_000 });
});

test("the end of a numbered range opens its own page", async ({ page }) => {
  await mockProject(page, {
    style: "numbered",
    content: `<p>Many.${marker(1, DOCUMENT_ID, 2)}${marker(2, DOCUMENT_ID, 3)}${marker(3, DOCUMENT_ID, 4)}</p>`,
  });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  const shown = editor(page).locator("span.citation:visible");
  await expect(shown).toHaveText(["[1", "–3]"]);
  // The number inside the range takes no space and can't show as selected.
  await expect(editor(page).locator("span.citation").nth(2)).toHaveCSS("display", "none");

  await shown.nth(1).click();
  await expect(page.getByLabel("Current page")).toHaveValue("4", { timeout: 15_000 });
});

test("typing between two citations splits their group, and deleting it joins them", async ({ page }) => {
  await mockProject(page, { style: "numbered", content: `<p>Claim.${marker(1, DOCUMENT_ID, 3)}${marker(2, NG, 1)}</p>` });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await reads(page, "Claim.[1, 2]");

  await paragraph(page).click();
  await page.keyboard.press("End");
  // The first ArrowLeft selects the last citation (an inline atom); the
  // second puts the caret between the two.
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type(" and ");
  await reads(page, "Claim.[1] and [2]");

  // Deleting back to the first space: what's left between them is only
  // whitespace, so they join (that space stays in the article, hidden).
  for (let i = 0; i < " and".length; i += 1) await page.keyboard.press("Backspace");
  await reads(page, "Claim.[1, 2]");

  // The caret now sits right after "[1" on screen, so one more Backspace
  // removes that citation (with the hidden space), as the reader would expect.
  await page.keyboard.press("Backspace");
  await reads(page, "Claim.[2]");
});

test("a citation inserted next to another joins its group at once", async ({ page }) => {
  await mockProject(page, { content: `<p>Claim.${marker(1, DOCUMENT_ID, 3)}</p>` });
  // Hold saves, so what's shown can't come from a save's response.
  await page.route(`**/api/articles/${ARTICLE_ID}`, () => undefined);

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await reads(page, "Claim.(Vaswani & Shazeer, 2017, p. 3)");

  await paragraph(page).click();
  await page.keyboard.press("End");
  await page.getByRole("button", { name: "Insert citation" }).click();
  const form = page.getByRole("form", { name: "Insert citation" });
  await form.getByLabel("Page").fill("4");
  await form.getByRole("button", { name: "Insert" }).click();

  await reads(page, "Claim.(Vaswani & Shazeer, 2017, pp. 3, 4)");
});

test("switching style regroups the same citations", async ({ page }) => {
  await mockProject(page, {
    style: "numbered",
    content: `<p>Claim.${marker(1, DOCUMENT_ID, 3)}${marker(2, NG, 1)}</p>`,
  });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await reads(page, "Claim.[1, 2]");

  await page.getByRole("button", { name: "Article options" }).click();
  await page.getByRole("radio", { name: /^Author-year/ }).click();
  await reads(page, "Claim.(Ng, 2019, p. 1; Vaswani & Shazeer, 2017, p. 3)");
  await page.getByRole("radio", { name: /^Numbered/ }).click();
  await reads(page, "Claim.[1, 2]");
});

test("an edit saves every citation as written, not as grouped", async ({ page }) => {
  const state = await mockProject(page, {
    content: `<p>Claim.${marker(2, DOCUMENT_ID, 3)} ${marker(1, NG, 1)}${marker(2, DOCUMENT_ID, 3)}</p><p>More.</p>`,
  });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await reads(page, "Claim.(Ng, 2019, p. 1; Vaswani & Shazeer, 2017, p. 3)");
  await paragraph(page, 1).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Edited.");

  await expect.poll(() => state.saves.length).toBeGreaterThan(0);
  const saved = String(state.saves.at(-1)?.content);
  // Three markers, in written order, each as its number, the space kept.
  const markers = [...saved.matchAll(/data-citation="(\d)" data-doc="([^"]+)" data-page="(\d)"[^>]*>\[(\d)\]/g)];
  expect(markers.map((m) => [m[1], m[2], m[3], m[4]])).toEqual([
    ["2", DOCUMENT_ID, "3", "2"],
    ["1", NG, "1", "1"],
    ["2", DOCUMENT_ID, "3", "2"],
  ]);
  expect(saved).toMatch(/\[2\]<\/span> <span/);
  expect(saved).not.toContain("Ng, 2019");
});

test("printing shows the merged groups", async ({ page }) => {
  await mockProject(page, {
    style: "numbered",
    content: `<p>Many.${marker(1, DOCUMENT_ID, 2)} ${marker(2, DOCUMENT_ID, 3)} ${marker(3, NG, 1)} End.</p>`,
  });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await reads(page, "Many.[1–3] End.");
  await page.emulateMedia({ media: "print" });

  await reads(page, "Many.[1–3] End.");
  await expect(editor(page).locator("span.citation:visible")).toHaveText(["[1", "–3]"]);
});
