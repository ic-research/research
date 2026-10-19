import { expect, test, type Page } from "@playwright/test";

import { DOCUMENT_ID, PROJECT_ID, mockSampleDocument } from "./pdfHelpers";

// The Write layout: the article's actions in the studio header (one
// primary action and a ⋯ menu), Extend on the selected text, Evaluate in the
// Review tab, formatting in one row plus More, and References at the end of
// the document. The API is mocked.
const ARTICLE_ID = "77777777-7777-7777-7777-777777777777";

function marker(number: number, page: number) {
  return `<span class="citation" data-citation="${number}" data-doc="${DOCUMENT_ID}" data-page="${page}">[${number}]</span>`;
}

async function mockArticle(
  page: Page,
  { title = "Draft", content = `<p>Attention suffices.${marker(1, 3)}</p>`, evaluation = null as object | null } = {},
) {
  const sent: { extend: Record<string, unknown>[]; saves: Record<string, unknown>[] } = { extend: [], saves: [] };
  const body = () => ({
    id: ARTICLE_ID,
    title,
    content,
    updated_at: new Date().toISOString(),
    references: content.includes("citation") ? [{ number: 1, document_id: DOCUMENT_ID, page: 3, snippet: "", source_excerpt_id: null }] : [],
    citation_style: "numbered",
    citation_display: {
      names: { [DOCUMENT_ID]: '"Sample Paper," n.d.' },
      entries: content.includes("citation")
        ? [{ key: "1", label: "[1]", text: "Sample Paper. (n.d.).", link: null, page: 3, document_id: DOCUMENT_ID, missing_details: true, removed: false }]
        : [],
    },
    evaluation,
    pending_proposal: null,
  });
  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    await route.fulfill({ json: body() });
  });
  await page.route(`**/api/articles/${ARTICLE_ID}`, async (route) => {
    sent.saves.push(route.request().postDataJSON() ?? {});
    await route.fulfill({ json: body() });
  });
  await page.route(`**/api/articles/${ARTICLE_ID}/extend`, async (route) => {
    sent.extend.push(route.request().postDataJSON() ?? {});
    await route.fulfill({ status: 201, json: { selected_passage: "Attention suffices.", suggestion: "And more." } });
  });
  return sent;
}

const article = (page: Page) => page.getByRole("region", { name: "Article" });

test("the header carries the article's actions; the article carries only the document", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticle(page);

  await page.goto(`/projects/${PROJECT_ID}/write`);
  const header = page.getByRole("main").locator("header").first();

  await expect(header.getByRole("button", { name: "Regenerate" })).toBeVisible();
  await expect(header.getByRole("button", { name: "Article options" })).toBeVisible();
  await expect(header.getByRole("heading", { name: "Sample project" })).toBeVisible();
  // No writing-time clutter in the article itself.
  for (const name of ["Evaluate", "Extend", "Export", "Regenerate"]) {
    await expect(article(page).getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  // One formatting row (undo/redo, marks, lists, link, citation, More); the
  // rest behind More.
  await expect(page.getByRole("toolbar", { name: "Formatting" }).getByRole("button")).toHaveCount(11);
});

test("Read and Write share one header: the title outside the panels and a Read | Write switch", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticle(page);

  const headerOf = async () => {
    const header = page.getByRole("main").locator("header").first();
    const title = header.getByRole("heading", { level: 1 });
    await expect(title).toBeVisible();
    // The title sits above the panels, not inside one.
    expect(await title.evaluate((el) => Boolean(el.closest("section, aside")))).toBe(false);
    return { header, box: (await title.boundingBox())! };
  };

  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);
  const read = await headerOf();
  const modes = read.header.getByRole("navigation", { name: "Studio mode" });
  await expect(modes.getByRole("link", { name: "Read" })).toHaveAttribute("aria-current", "page");
  await expect(read.header.getByRole("button", { name: "Add paper" })).toBeVisible();
  // Write is reachable from the header even with the companion closed.
  await page.getByRole("button", { name: "Hide companion" }).click();
  await expect(modes.getByRole("link", { name: "Write" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Write" })).toHaveCount(1);

  await modes.getByRole("link", { name: "Write" }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT_ID}/write$`));
  const write = await headerOf();
  await expect(write.header.getByRole("link", { name: "Write" })).toHaveAttribute("aria-current", "page");
  // Same place on both screens.
  expect(Math.abs(write.box.x - read.box.x)).toBeLessThan(2);
  expect(Math.abs(write.box.y - read.box.y)).toBeLessThan(2);

  await write.header.getByRole("link", { name: "Read" }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT_ID}$`));
});

test("selecting text offers Extend, which extends exactly that passage", async ({ page }) => {
  await mockSampleDocument(page);
  const sent = await mockArticle(page);

  await page.goto(`/projects/${PROJECT_ID}/write`);
  const selection = page.getByRole("toolbar", { name: "Selection" });
  await expect(selection).toBeHidden();

  await page.getByLabel("article-editor").getByText("Attention suffices.").click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await expect(selection).toBeVisible();
  await selection.getByRole("button", { name: "Extend" }).click();

  await expect.poll(() => sent.extend.length).toBe(1);
  expect(String(sent.extend[0].selected_passage)).toContain("suffices");
  await expect(page.getByText("And more.")).toBeVisible();
});

test("More opens a panel that Escape closes, returning focus to it", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticle(page);

  await page.goto(`/projects/${PROJECT_ID}/write`);
  const trigger = page.getByRole("button", { name: "More formatting" });
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  const panel = page.getByRole("dialog", { name: "More formatting" });
  await expect(panel.getByRole("group", { name: "Format" })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(trigger).toBeFocused();

  // A click elsewhere closes it too.
  await trigger.click();
  await page.getByLabel("article-editor").click();
  await expect(panel).toHaveCount(0);
});

test("export waits for a draft, and says so", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticle(page, { title: "", content: "" });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await page.getByRole("button", { name: "Article options" }).click();
  const options = page.getByRole("dialog", { name: "Article options" });

  for (const name of ["PDF (Print)", "Word (.docx)", "Markdown (.md)"]) {
    await expect(options.getByRole("button", { name })).toBeDisabled();
  }
  await expect(options.getByText("Write or generate a draft to export it.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Generate article" })).toBeVisible();
});

test("the Review tab can evaluate again once a report exists", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticle(page, {
    evaluation: { coverage_gaps: [], unsupported_claims: [], uncited_claims: [], overall_assessment: "Fine.", stale: true },
  });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await page.getByRole("tab", { name: "Review" }).click();

  await expect(page.getByText(/earlier version of the article/i)).toBeVisible();
  await expect(page.getByRole("tabpanel").getByRole("button", { name: "Evaluate" })).toBeEnabled();
});

test("the title wraps and Enter doesn't break it", async ({ page }) => {
  await mockSampleDocument(page);
  const sent = await mockArticle(page);

  await page.goto(`/projects/${PROJECT_ID}/write`);
  const title = page.getByLabel("article-title");
  await title.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type(" and a much longer subtitle that runs well past one line of the page");

  await expect(title).toHaveValue(/^Draft and a much longer subtitle/);
  await expect.poll(() => sent.saves.length).toBeGreaterThan(0);
  expect(String(sent.saves.at(-1)?.title)).not.toContain("\n");
  // It wraps rather than being cut off: taller than one line.
  const box = await title.boundingBox();
  expect(box!.height).toBeGreaterThan(50);
});

test("References end the document, in the same scroll as the article", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticle(page);

  await page.goto(`/projects/${PROJECT_ID}/write`);
  const references = page.getByRole("region", { name: "References" });
  await expect(references).toBeVisible();

  const sameScroll = await references.evaluate((element) => {
    const editor = document.querySelector('[aria-label="article-editor"]')!;
    const scrollerOf = (node: Element) => {
      for (let el: Element | null = node.parentElement; el; el = el.parentElement) {
        if (getComputedStyle(el).overflowY === "auto") return el;
      }
      return null;
    };
    const after = editor.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING;
    return Boolean(after) && scrollerOf(element) === scrollerOf(editor);
  });
  expect(sameScroll).toBe(true);
});

test("in a narrow studio the rail moves below the article instead of squeezing it", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticle(page);
  await page.setViewportSize({ width: 820, height: 900 });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await expect(page.getByLabel("article-editor")).toBeVisible();
  const articleBox = (await article(page).boundingBox())!;
  const railBox = (await page.getByRole("tab", { name: "Notes" }).boundingBox())!;

  expect(railBox.y).toBeGreaterThan(articleBox.y + articleBox.height - 1);
  expect(articleBox.width).toBeGreaterThan(450);
});
