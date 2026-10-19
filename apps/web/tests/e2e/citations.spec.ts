import path from "path";
import { expect, test, type Page } from "@playwright/test";

import { DOCUMENT_ID, FIXTURE_PDF, PROJECT_ID, mockSampleDocument, selectSamplePassage } from "./pdfHelpers";

// specs/007-citations-references, T012/T013: clicking a citation in Write
// opens its source in Paper peek at the cited page, or explains that the
// source is gone. T017: a citation inserted by hand behaves the same way.
// T018/T019: the whole path from quoting a PDF passage to a working
// citation, and citations to two papers in one draft.
const ARTICLE_ID = "77777777-7777-7777-7777-777777777777";
const MULTIPAGE_PDF = path.join(__dirname, "..", "fixtures", "multipage.pdf");
const REMOVED_DOCUMENT_ID = "99999999-9999-9999-9999-999999999999";

async function mockArticleCitingPage(page: Page, documentId: string, citedPage: number) {
  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title: "Draft",
        content:
          "<p>Ternary quantization represents weights using only three levels." +
          `<span class="citation" data-citation="1" data-doc="${documentId}" data-page="${citedPage}">[1]</span></p>`,
        updated_at: new Date().toISOString(),
        references: [
          { number: 1, document_id: documentId, page: citedPage, snippet: "Ternary…", source_excerpt_id: null },
        ],
        citation_style: "numbered",
        citation_display: numberedDisplay([{ number: 1, document_id: documentId, page: citedPage }]),
        evaluation: null,
        pending_proposal: null,
      }),
    });
  });
}

test("clicking a citation opens Paper peek at the cited page", async ({ page }) => {
  await mockSampleDocument(page);
  // A 5-page paper, so landing on page 4 proves an actual jump rather than
  // the viewer's default first page.
  await page.route(`**/api/documents/${DOCUMENT_ID}/file`, async (route) => {
    await route.fulfill({ status: 200, contentType: "application/pdf", path: MULTIPAGE_PDF });
  });
  await mockArticleCitingPage(page, DOCUMENT_ID, 4);

  await page.goto(`/projects/${PROJECT_ID}/write`);
  const peek = page.getByRole("button", { name: "Paper peek" });
  await expect(peek).toHaveAttribute("aria-pressed", "false");

  await page.getByLabel("article-editor").locator("span.citation").click();

  await expect(peek).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Current page")).toHaveValue("4", { timeout: 15000 });
});

test("clicking the same citation again soon after still opens its page", async ({ page }) => {
  // ProseMirror counts a repeat click on the same spot within half a second
  // as a double-click, which never reached the citation handler: clicking a
  // citation again right after scrolling Paper peek away did nothing. A
  // frozen clock (timers still run) makes every repeat click count as one.
  await page.clock.setFixedTime(new Date("2026-10-19T12:00:00Z"));
  await mockSampleDocument(page);
  await page.route(`**/api/documents/${DOCUMENT_ID}/file`, async (route) => {
    await route.fulfill({ status: 200, contentType: "application/pdf", path: MULTIPAGE_PDF });
  });
  await mockArticleCitingPage(page, DOCUMENT_ID, 4);

  await page.goto(`/projects/${PROJECT_ID}/write`);
  const citation = page.getByLabel("article-editor").locator("span.citation");
  await citation.click();
  await expect(page.getByLabel("Current page")).toHaveValue("4", { timeout: 15000 });

  await page.getByLabel("Current page").fill("1");
  await page.getByLabel("Current page").press("Enter");
  await expect(page.getByLabel("Current page")).toHaveValue("1");
  await citation.click();
  await expect(page.getByLabel("Current page")).toHaveValue("4", { timeout: 15000 });

  // And a real double-click opens it too.
  await page.getByLabel("Current page").fill("2");
  await page.getByLabel("Current page").press("Enter");
  await expect(page.getByLabel("Current page")).toHaveValue("2");
  await citation.dblclick();
  await expect(page.getByLabel("Current page")).toHaveValue("4", { timeout: 15000 });
});

test("a citation whose paper was removed explains why instead of opening nothing", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticleCitingPage(page, REMOVED_DOCUMENT_ID, 2);

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await page.getByLabel("article-editor").locator("span.citation").click();

  await expect(page.getByText("This citation's source is no longer in this project.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Paper peek" })).toHaveAttribute("aria-pressed", "false");
});

test("the evaluation lists factual claims that have no citation", async ({ page }) => {
  await mockSampleDocument(page);
  const updatedAt = new Date().toISOString();
  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title: "Draft",
        content: "<p>Dropless routing increases memory use.</p>",
        updated_at: updatedAt,
        references: [],
        evaluation: {
          coverage_gaps: [],
          unsupported_claims: [],
          uncited_claims: ["Dropless routing increases memory use."],
          overall_assessment: "One claim is not cited.",
          stale: false,
        },
        pending_proposal: null,
      }),
    });
  });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await page.getByRole("tab", { name: "Review" }).click();

  const review = page.getByRole("tabpanel", { name: "Review" });
  await expect(review.getByText("Claims without a citation")).toBeVisible();
  await expect(review.getByText("Dropless routing increases memory use.")).toBeVisible();
  await expect(review.getByText(/No coverage gaps/)).toHaveCount(0);
});

/** What the server's sync_references() answers a save with: one reference
 * per citation number in the saved content. */
function referencesIn(content: string) {
  const references = [...content.matchAll(/data-citation="(\d+)" data-doc="([^"]+)" data-page="(\d+)"/g)].map(
    ([, number, documentId, citedPage]) => ({
      number: Number(number),
      document_id: documentId,
      page: Number(citedPage),
      snippet: "",
      source_excerpt_id: null,
    }),
  );
  return references.filter((ref, i) => references.findIndex((r) => r.number === ref.number) === i);
}

const TITLES: Record<string, string> = { [DOCUMENT_ID]: "Sample Paper", "33333333-3333-3333-3333-333333333333": "Second Paper" };

/** What the API sends for displaying these references in numbered style
 * (specs/011-author-year-citations): the papers have no authors or year, so
 * entries read "Title. (n.d.)." and are flagged as missing details. */
function numberedDisplay(references: { number: number; document_id: string; page: number }[]) {
  return {
    names: Object.fromEntries(Object.entries(TITLES).map(([id, title]) => [id, `"${title}," n.d.`])),
    entries: references.map((ref) => ({
      key: String(ref.number),
      label: `[${ref.number}]`,
      text: TITLES[ref.document_id] ? `${TITLES[ref.document_id]}. (n.d.).` : "Source removed from this project.",
      link: null,
      page: ref.page,
      document_id: ref.document_id,
      missing_details: Boolean(TITLES[ref.document_id]),
      removed: !TITLES[ref.document_id],
    })),
  };
}

function references(page: Page) {
  return page.getByRole("region", { name: "References" });
}

/** The multi-page paper, with a detail response that reports its real page
 * count (the shared mock says 1), plus an article whose saves are echoed
 * back with references read off the saved markers — the server's own
 * sync_references() is covered by the backend tests. */
async function mockManualCitationArticle(page: Page, initialContent: string) {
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

  const saved = { content: initialContent };
  const articleBody = () =>
    JSON.stringify({
      id: ARTICLE_ID,
      title: "Draft",
      content: saved.content,
      updated_at: new Date().toISOString(),
      references: referencesIn(saved.content),
      citation_style: "numbered",
      citation_display: numberedDisplay(referencesIn(saved.content)),
      evaluation: null,
      pending_proposal: null,
    });
  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: articleBody() });
  });
  await page.route(`**/api/articles/${ARTICLE_ID}`, async (route) => {
    saved.content = route.request().postDataJSON()?.content ?? saved.content;
    await route.fulfill({ status: 200, contentType: "application/json", body: articleBody() });
  });
  return saved;
}

async function insertCitationAtEnd(page: Page, citedPage: number) {
  await page.getByLabel("article-editor").locator("p").last().click();
  await page.keyboard.press("End");
  await page.getByRole("button", { name: "Insert citation" }).click();
  const form = page.getByRole("form", { name: "Insert citation" });
  await expect(form.getByText("of 5")).toBeVisible();
  await form.getByLabel("Page").fill(String(citedPage));
  await form.getByRole("button", { name: "Insert" }).click();
}

test("a citation inserted by hand renders, is listed and opens its page like a generated one", async ({
  page,
}) => {
  await mockSampleDocument(page);
  const saved = await mockManualCitationArticle(page, "<p>A sentence I wrote myself.</p>");

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await insertCitationAtEnd(page, 4);

  const citation = page.getByLabel("article-editor").locator("span.citation");
  await expect(citation).toHaveText("[1]");
  await expect(citation).toHaveAttribute("data-doc", DOCUMENT_ID);
  await expect(citation).toHaveAttribute("data-page", "4");
  await expect.poll(() => saved.content).toContain(`data-doc="${DOCUMENT_ID}" data-page="4"`);
  await expect(references(page)).toContainText("[1]Sample Paper. (n.d.). (p. 4)");

  const peek = page.getByRole("button", { name: "Paper peek" });
  await citation.click();
  await expect(peek).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Current page")).toHaveValue("4", { timeout: 15000 });
});

test("a manual citation reuses the number of the same source and takes the next one otherwise", async ({
  page,
}) => {
  await mockSampleDocument(page);
  await mockManualCitationArticle(
    page,
    "<p>Generated claim." +
      `<span class="citation" data-citation="1" data-doc="${DOCUMENT_ID}" data-page="4">[1]</span></p>` +
      "<p>My sentence.</p>",
  );

  await page.goto(`/projects/${PROJECT_ID}/write`);
  const citations = page.getByLabel("article-editor").locator("span.citation");
  await expect(citations).toHaveCount(1);

  await insertCitationAtEnd(page, 4);
  await expect(citations).toHaveText(["[1]", "[1]"]);

  await insertCitationAtEnd(page, 2);
  // The two manual citations sit side by side, so they read as one group
  // (specs/012-merged-citations); the numbers are what this test is about.
  await expect(citations).toHaveText(["[1]", "[1", ", 2]"]);
  await expect(page.getByLabel("article-editor").locator("p").last()).toHaveText("My sentence.[1, 2]");
  await expect(references(page)).toContainText("Sample Paper. (n.d.). (p. 2)");
});

test("the page field rejects a page past the end of the paper", async ({ page }) => {
  await mockSampleDocument(page);
  await mockManualCitationArticle(page, "<p>My sentence.</p>");

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await page.getByLabel("article-editor").locator("p").last().click();
  await page.getByRole("button", { name: "Insert citation" }).click();
  const form = page.getByRole("form", { name: "Insert citation" });
  await expect(form.getByText("of 5")).toBeVisible();
  await form.getByLabel("Page").fill("9");
  await expect(form.getByRole("button", { name: "Insert" })).toBeDisabled();
});

/** Serves the 5-page fixture as DOCUMENT_ID, reporting its real page count. */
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

/** The title shown at the top of Paper peek. */
function peekTitle(page: Page) {
  return page.getByRole("region", { name: "Paper peek" }).getByRole("heading");
}

function peekText(page: Page, text: string) {
  return page
    .locator(".react-pdf__Page__textContent span, .react-pdf__Page__textLayer span, .textLayer span")
    .filter({ hasText: text });
}

test("a passage quoted from page 3 becomes a citation that opens page 3", async ({ page }) => {
  const noteId = "44444444-4444-4444-4444-444444444444";
  const quote = { body: null as { quoted_text: string; document_id: string; page: number } | null };
  const note = { content: "" };
  const emptyArticle = {
    id: ARTICLE_ID,
    title: "",
    content: "",
    updated_at: new Date().toISOString(),
    references: [],
    evaluation: null,
    pending_proposal: null,
  };

  await mockSampleDocument(page);
  await mockMultipagePaper(page);
  const noteBody = () =>
    JSON.stringify({ note_id: noteId, content: note.content, updated_at: new Date().toISOString(), pending_proposal: null });
  await page.route(`**/api/projects/${PROJECT_ID}/note`, async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: noteBody() });
  });
  await page.route(`**/api/projects/${PROJECT_ID}/notes/quote`, async (route) => {
    quote.body = route.request().postDataJSON();
    note.content = `${quote.body?.quoted_text ?? ""}\n`;
    await route.fulfill({ status: 200, contentType: "application/json", body: noteBody() });
  });
  // Generate answers with what the server produces for this quote — the
  // draft echoing it, cited to the document and page the viewer sent. The
  // server's own matching is covered by tests/integration/test_citation_flow.py.
  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    if (route.request().method() !== "POST" || !quote.body) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(emptyArticle) });
      return;
    }
    const { quoted_text, document_id, page: citedPage } = quote.body;
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        ...emptyArticle,
        title: "Draft",
        content:
          `<h2>Overview</h2><p>${quoted_text}` +
          `<span class="citation" data-citation="1" data-doc="${document_id}" data-page="${citedPage}">[1]</span></p>`,
        references: [
          { number: 1, document_id, page: citedPage, snippet: quoted_text, source_excerpt_id: "e1" },
        ],
        citation_display: numberedDisplay([{ number: 1, document_id, page: citedPage }]),
      }),
    });
  });

  await page.route(`**/api/articles/${ARTICLE_ID}`, async (route) => {
    const { title, content } = route.request().postDataJSON() ?? {};
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...emptyArticle,
        title,
        content,
        references: referencesIn(content ?? ""),
        citation_display: numberedDisplay(referencesIn(content ?? "")),
      }),
    });
  });

  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);
  await selectSamplePassage(page, { snippet: "page 3 marker" });
  await page.getByRole("menuitem", { name: "Add to notes" }).click();
  await expect.poll(() => quote.body).toMatchObject({ document_id: DOCUMENT_ID, page: 3 });

  await page.getByRole("link", { name: "Write" }).click();
  await page.getByRole("button", { name: "Generate article" }).click();

  const citation = page.getByLabel("article-editor").locator("span.citation");
  await expect(citation).toHaveText("[1]");
  await expect(references(page)).toContainText("[1]Sample Paper. (n.d.). (p. 3)");

  await citation.click();
  await expect(page.getByRole("button", { name: "Paper peek" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Current page")).toHaveValue("3", { timeout: 15000 });
  await expect(peekText(page, "page 3 marker")).toBeVisible();
});

test("citations to two papers get distinct numbers and each opens its own paper", async ({ page }) => {
  const secondPaperId = "33333333-3333-3333-3333-333333333333";
  await mockSampleDocument(page, secondPaperId);
  await mockSampleDocument(page);
  await mockMultipagePaper(page);
  // Both papers in one project (each mockSampleDocument call lists only its own).
  await page.route(`**/api/projects/${PROJECT_ID}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: PROJECT_ID,
        title: "Sample project",
        created_at: new Date().toISOString(),
        last_opened_at: null,
        documents: [
          { id: DOCUMENT_ID, project_id: PROJECT_ID, title: "Sample Paper", ingestion_status: "ready", last_opened_at: null },
          { id: secondPaperId, project_id: PROJECT_ID, title: "Second Paper", ingestion_status: "ready", last_opened_at: null },
        ],
      }),
    });
  });
  await page.route(`**/api/documents/${secondPaperId}/file`, async (route) => {
    await route.fulfill({ status: 200, contentType: "application/pdf", path: FIXTURE_PDF });
  });
  // Its detail must agree with the project listing ("Second Paper"): the
  // shared mock answers every paper's detail as "Sample Paper".
  await page.route(`**/api/documents/${secondPaperId}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: secondPaperId,
        project_id: PROJECT_ID,
        title: "Second Paper",
        ingestion_status: "ready",
        page_count: 1,
        normalized_content_url: `/api/documents/${secondPaperId}/file`,
      }),
    });
  });
  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title: "Draft",
        content:
          "<p>Routing is sparse." +
          `<span class="citation" data-citation="1" data-doc="${DOCUMENT_ID}" data-page="4">[1]</span>` +
          " Weights are ternary." +
          `<span class="citation" data-citation="2" data-doc="${secondPaperId}" data-page="1">[2]</span></p>`,
        updated_at: new Date().toISOString(),
        references: [
          { number: 1, document_id: DOCUMENT_ID, page: 4, snippet: "Routing…", source_excerpt_id: "e1" },
          { number: 2, document_id: secondPaperId, page: 1, snippet: "Weights…", source_excerpt_id: "e2" },
        ],
        citation_style: "numbered",
        citation_display: numberedDisplay([
          { number: 1, document_id: DOCUMENT_ID, page: 4 },
          { number: 2, document_id: secondPaperId, page: 1 },
        ]),
        evaluation: null,
        pending_proposal: null,
      }),
    });
  });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  const citations = page.getByLabel("article-editor").locator("span.citation");
  await expect(citations).toHaveText(["[1]", "[2]"]);
  await expect(references(page)).toContainText("[1]Sample Paper. (n.d.). (p. 4)");
  await expect(references(page)).toContainText("[2]Second Paper. (n.d.). (p. 1)");

  await citations.nth(0).click();
  await expect(page.getByLabel("Current page")).toHaveValue("4", { timeout: 15000 });
  await expect(peekText(page, "page 4 marker")).toBeVisible();
  await expect(peekTitle(page)).toHaveText("Sample Paper");

  await citations.nth(1).click();
  await expect(peekTitle(page)).toHaveText("Second Paper", { timeout: 15000 });
  await expect(peekText(page, "Attention mechanisms")).toBeVisible({ timeout: 15000 });
  await expect(peekText(page, "Multipage fixture")).toHaveCount(0);
  await expect(page.getByLabel("Current page")).toHaveValue("1");

  // And back again: the first paper reopens at its cited page.
  await citations.nth(0).click();
  await expect(peekTitle(page)).toHaveText("Sample Paper", { timeout: 15000 });
  await expect(peekText(page, "page 4 marker")).toBeVisible({ timeout: 15000 });
  await expect(page.getByLabel("Current page")).toHaveValue("4", { timeout: 15000 });

  // Scrolled away, the same citation still takes the researcher back.
  await page.getByLabel("Current page").fill("1");
  await page.getByLabel("Current page").press("Enter");
  await expect(page.getByLabel("Current page")).toHaveValue("1");
  await citations.nth(0).click();
  await expect(page.getByLabel("Current page")).toHaveValue("4", { timeout: 15000 });
});

test("Paper peek names the paper it shows", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticleCitingPage(page, DOCUMENT_ID, 1);
  await page.goto(`/projects/${PROJECT_ID}/write`);

  await page.getByRole("button", { name: "Paper peek" }).click();

  const title = peekTitle(page);
  await expect(title).toHaveText("Sample Paper");
  await expect(title).toHaveAttribute("title", "Sample Paper"); // full title on hover when truncated
});
