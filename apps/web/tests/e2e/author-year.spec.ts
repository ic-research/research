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
  title: string;
  style: "numbered" | "author_year";
  names: Record<string, string>;
  entries: Record<string, unknown>[];
  content: string;
  /** How many times the article was fetched. */
  fetches: number;
  /** A suggestion waiting for review, shown when the article loads. */
  proposal: { selected_passage: string; suggestion: string } | null;
  /** The API is looking up some papers' authors in the background. */
  lookupPending: boolean;
  /** Every PATCH body the page sent. */
  saves: Record<string, unknown>[];
  /** Style changes answer with this status (200 by default). */
  styleStatus?: number;
  /** Held style changes wait for this before answering. */
  styleGate?: Promise<void>;
  /** Held content saves answer, when this resolves, with the article as it
   * was when they arrived. */
  saveGate?: Promise<void>;
}

async function mockArticle(page: Page, initial: Partial<ArticleState> = {}) {
  const state: ArticleState = {
    title: "Draft",
    style: "author_year",
    names: { [DOCUMENT_ID]: "Vaswani & Shazeer, 2017" },
    entries: [],
    content: CONTENT,
    fetches: 0,
    proposal: null,
    lookupPending: false,
    saves: [],
    ...initial,
  };
  const body = () =>
    JSON.stringify({
      id: ARTICLE_ID,
      title: state.title,
      content: state.content,
      updated_at: new Date().toISOString(),
      references: referencesIn(state.content),
      citation_style: state.style,
      citation_display: { names: state.names, entries: state.entries, lookup_pending: state.lookupPending },
      evaluation: null,
      pending_proposal: state.proposal,
    });
  await page.route(`**/api/projects/${PROJECT_ID}/article`, async (route) => {
    state.fetches += 1;
    await route.fulfill({ status: 200, contentType: "application/json", body: body() });
  });
  await page.route(`**/api/articles/${ARTICLE_ID}`, async (route) => {
    const sent = route.request().postDataJSON() ?? {};
    state.saves.push(sent);
    if (sent.citation_style) {
      await state.styleGate;
      if (state.styleStatus && state.styleStatus !== 200) {
        await route.fulfill({ status: state.styleStatus, body: "{}" });
        return;
      }
      state.style = sent.citation_style;
      await route.fulfill({ status: 200, contentType: "application/json", body: body() });
      return;
    }
    if (typeof sent.content === "string") state.content = sent.content;
    const answer = body();
    await state.saveGate;
    await route.fulfill({ status: 200, contentType: "application/json", body: answer });
  });
  return state;
}

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

// The citation style lives in the ⋯ Article options menu (Write layout).
const STYLE_LABELS = { numbered: "Numbered", author_year: "Author-year" } as const;
type Style = keyof typeof STYLE_LABELS;
const optionsPanel = (page: Page) => page.getByRole("dialog", { name: "Article options" });
const styleRadio = (page: Page, style: Style) =>
  optionsPanel(page).getByRole("radio", { name: new RegExp(`^${STYLE_LABELS[style]}`) });

async function openOptions(page: Page) {
  if (!(await optionsPanel(page).isVisible())) await page.getByRole("button", { name: "Article options" }).click();
  await expect(optionsPanel(page)).toBeVisible();
}

async function chooseStyle(page: Page, style: Style) {
  await openOptions(page);
  await styleRadio(page, style).click();
}

async function expectStyle(page: Page, style: Style) {
  await openOptions(page);
  await expect(styleRadio(page, style)).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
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


// T011: the style switch.

test("switching style relabels every citation and saves only the style", async ({ page }) => {
  await mockSampleDocument(page);
  const state = await mockArticle(page, { style: "numbered" });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await expect(citations(page)).toHaveText(["[1]", "[2]"]);
  await expectStyle(page, "numbered");

  await chooseStyle(page, "author_year");

  await expect(citations(page)).toHaveText(["(Vaswani & Shazeer, 2017, p. 3)", "(source removed, p. 2)"]);
  expect(state.saves).toEqual([{ citation_style: "author_year" }]);

  await chooseStyle(page, "numbered");
  await expect(citations(page)).toHaveText(["[1]", "[2]"]);
  expect(state.saves).toEqual([{ citation_style: "author_year" }, { citation_style: "numbered" }]);
  // Switching is not an edit: no content save followed.
  await page.waitForTimeout(1500);
  expect(state.saves).toHaveLength(2);
});

test("the chosen style is still there after a reload", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticle(page, { style: "numbered" });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await chooseStyle(page, "author_year");
  await expect(citations(page).first()).toHaveText("(Vaswani & Shazeer, 2017, p. 3)");

  await page.reload();

  await expectStyle(page, "author_year");
  await expect(citations(page).first()).toHaveText("(Vaswani & Shazeer, 2017, p. 3)");
});

test("the switch waits for a slow change and can't be used meanwhile", async ({ page }) => {
  await mockSampleDocument(page);
  const held = gate();
  await mockArticle(page, { style: "numbered", styleGate: held.opened });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await chooseStyle(page, "author_year");

  // E.g. the server looking up older imports' authors.
  await expect(styleRadio(page, "author_year")).toBeDisabled();
  await expect(optionsPanel(page).getByRole("radiogroup")).toHaveAttribute("aria-busy", "true");
  await expect(citations(page).first()).toHaveText("[1]");

  held.open();
  await expect(styleRadio(page, "author_year")).toBeEnabled();
  await expect(citations(page).first()).toHaveText("(Vaswani & Shazeer, 2017, p. 3)");
});

test("a failed switch says so and keeps the style", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticle(page, { style: "numbered", styleStatus: 500 });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await chooseStyle(page, "author_year");

  await expect(page.getByText("Couldn't change the citation style. Try again.")).toBeVisible();
  await expect(styleRadio(page, "numbered")).toHaveAttribute("aria-checked", "true");
  await expect(styleRadio(page, "author_year")).toBeEnabled();
  await expect(citations(page).first()).toHaveText("[1]");
});

test("the switch is disabled while an AI action runs", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticle(page, { style: "numbered" });
  const held = gate();
  await page.route(`**/api/articles/${ARTICLE_ID}/evaluate`, async (route) => {
    await held.opened;
    await route.fulfill({ status: 500, body: "{}" });
  });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await page.getByRole("tab", { name: "Review" }).click();
  await page.getByRole("button", { name: "Evaluate" }).click();

  // While it runs, the busy overlay covers the page: the options can't be
  // reached (and the switch is disabled underneath as well).
  await expect(page.getByRole("status", { name: "Evaluating article" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Article options" }).click({ timeout: 1_000 })).rejects.toThrow();
  held.open();
  await openOptions(page);
  await expect(styleRadio(page, "author_year")).toBeEnabled();
});

test("an autosave answered after a style change doesn't bring the old style back", async ({ page }) => {
  await mockSampleDocument(page);
  const held = gate();
  const state = await mockArticle(page, { style: "numbered", saveGate: held.opened });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await page.getByLabel("article-editor").locator("p").last().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Edited.");
  // The autosave is sent (as numbered) and held...
  await expect.poll(() => state.saves.filter((s) => "content" in s).length).toBe(1);

  // ...the style change is sent after it and answered first...
  await chooseStyle(page, "author_year");
  await expect(citations(page).first()).toHaveText("(Vaswani & Shazeer, 2017, p. 3)");

  // ...then the autosave's (older) answer arrives, still saying numbered.
  held.open();
  await page.waitForTimeout(500);
  await expectStyle(page, "author_year");
  await expect(citations(page).first()).toHaveText("(Vaswani & Shazeer, 2017, p. 3)");
});


// T012: the References panel and Edit details.

function entry(fields: Partial<Record<string, unknown>> & { key: string; text: string; document_id: string }) {
  return { label: null, link: null, page: null, missing_details: false, removed: false, ...fields };
}

const AUTHOR_YEAR_ENTRIES = [
  entry({
    key: "other",
    text: "Ng, A. (2019). Other results.",
    document_id: "44444444-4444-4444-4444-444444444444",
    link: { label: "https://doi.org/10.1/x", url: "https://doi.org/10.1/x" },
  }),
  entry({ key: DOCUMENT_ID, text: "Sample Paper. (n.d.).", document_id: DOCUMENT_ID, missing_details: true }),
  entry({ key: REMOVED_ID, text: "Source removed from this project.", document_id: REMOVED_ID, removed: true }),
];

const referencesPanel = (page: Page) => page.getByRole("region", { name: "References" });

/** PATCH /api/documents/{id}: records what was sent and answers like the
 * API, or with `failWith`. */
async function mockDetailsSave(page: Page, onSave?: (sent: Record<string, unknown>) => void, failWith?: object) {
  const sent: Record<string, unknown>[] = [];
  await page.route(`**/api/documents/${DOCUMENT_ID}`, async (route) => {
    if (route.request().method() !== "PATCH") {
      await route.fallback();
      return;
    }
    const body = route.request().postDataJSON();
    sent.push(body);
    if (failWith) {
      await route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify(failWith) });
      return;
    }
    onSave?.(body);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: DOCUMENT_ID,
        project_id: PROJECT_ID,
        title: body.title ?? "Sample Paper",
        ingestion_status: "ready",
        last_opened_at: null,
        authors: body.authors ?? null,
        year: body.year ?? null,
      }),
    });
  });
  return sent;
}

test("the References panel shows the API's entries in author-year order", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticle(page, { entries: AUTHOR_YEAR_ENTRIES });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  const items = referencesPanel(page).getByRole("listitem");

  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toContainText("Ng, A. (2019). Other results. https://doi.org/10.1/x");
  await expect(items.nth(0).getByRole("link", { name: "https://doi.org/10.1/x" })).toHaveAttribute(
    "href",
    "https://doi.org/10.1/x",
  );
  // Only the entry missing details says so and offers the fix.
  await expect(items.nth(1)).toContainText("Missing author or year");
  await expect(referencesPanel(page).getByRole("button", { name: "Add details" })).toHaveCount(1);
  await expect(items.nth(0)).not.toContainText("Missing author or year");
  // A removed source can't be fixed from here.
  await expect(items.nth(2)).toHaveText("Source removed from this project.");
});

test("numbered entries carry their number and page", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticle(page, {
    style: "numbered",
    entries: [
      entry({ key: "1", label: "[1]", text: "Ng, A. (2019). Other results.", document_id: "x", page: 3 }),
      entry({ key: "2", label: "[2]", text: "Ng, A. (2019). Other results.", document_id: "x", page: 9 }),
    ],
  });

  await page.goto(`/projects/${PROJECT_ID}/write`);

  await expect(referencesPanel(page).getByRole("listitem")).toHaveText([
    "[1]Ng, A. (2019). Other results. (p. 3)",
    "[2]Ng, A. (2019). Other results. (p. 9)",
  ]);
});

test("Add details saves only what changed and the citations follow", async ({ page }) => {
  await mockSampleDocument(page);
  const state = await mockArticle(page, {
    names: { [DOCUMENT_ID]: '"Sample Paper," n.d.' },
    entries: AUTHOR_YEAR_ENTRIES,
  });
  const sent = await mockDetailsSave(page, () => {
    state.names = { [DOCUMENT_ID]: "Vaswani & Shazeer, 2017" };
    state.entries = [entry({ key: DOCUMENT_ID, text: "Vaswani, A., & Shazeer, N. (2017). Sample Paper.", document_id: DOCUMENT_ID })];
  });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await expect(citations(page).first()).toHaveText('("Sample Paper," n.d., p. 3)');
  const fetchesBefore = state.fetches;

  await referencesPanel(page).getByRole("button", { name: "Add details" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit details" });
  await expect(dialog.getByLabel("Name")).toHaveValue("Sample Paper");
  await dialog.getByLabel("Authors").fill("Vaswani, Ashish\nShazeer, Noam");
  await dialog.getByLabel("Year").fill("2017");
  await dialog.getByRole("button", { name: "Save" }).click();

  await expect(dialog).toHaveCount(0);
  // The title wasn't touched, so it isn't sent.
  expect(sent).toEqual([
    { authors: [{ family: "Vaswani", given: "Ashish" }, { family: "Shazeer", given: "Noam" }], year: 2017 },
  ]);
  // The API formats names and entries, so the article is fetched again.
  await expect.poll(() => state.fetches).toBe(fetchesBefore + 1);
  await expect(citations(page).first()).toHaveText("(Vaswani & Shazeer, 2017, p. 3)");
  await expect(referencesPanel(page)).toContainText("Vaswani, A., & Shazeer, N. (2017). Sample Paper.");
  await expect(referencesPanel(page)).not.toContainText("Missing author or year");
  // No article text was saved along the way.
  expect(state.saves).toEqual([]);
});

test("Edit details in the paper menu shows the paper's details and checks them", async ({ page }) => {
  await mockSampleDocument(page);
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
          {
            id: DOCUMENT_ID,
            project_id: PROJECT_ID,
            project_ids: [PROJECT_ID],
            title: "Sample Paper",
            ingestion_status: "ready",
            last_opened_at: null,
            authors: [{ family: "Vaswani", given: "Ashish" }, { family: "Plato" }, { name: "World Health Organization" }],
            year: 2017,
          },
        ],
      }),
    });
  });
  const sent = await mockDetailsSave(page);

  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);
  await page.getByRole("button", { name: "Paper actions" }).first().click();
  await page.getByRole("menuitem", { name: "Edit details" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit details" });

  // One per line; a one-name person keeps a comma so it isn't read as an organization.
  await expect(dialog.getByLabel("Authors")).toHaveValue("Vaswani, Ashish\nPlato,\nWorld Health Organization");
  await expect(dialog.getByLabel("Year")).toHaveValue("2017");

  // Saving nothing changed sends nothing.
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([]);

  await page.getByRole("button", { name: "Paper actions" }).first().click();
  await page.getByRole("menuitem", { name: "Edit details" }).click();
  await dialog.getByLabel("Authors").fill(", Ashish");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Line 1 needs a family name before the comma.");
  await dialog.getByLabel("Authors").fill("Vaswani, Ashish\nPlato,\nWorld Health Organization");
  await dialog.getByLabel("Year").fill("twenty");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Year must be a number, like 2017.");
  expect(sent).toEqual([]);

  // A rename sends only the title.
  await dialog.getByLabel("Year").fill("2017");
  await dialog.getByLabel("Name").fill("Attention Is All You Need");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([{ title: "Attention Is All You Need" }]);
});

test("the API's message is shown when it rejects the details", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticle(page, { entries: AUTHOR_YEAR_ENTRIES });
  await mockDetailsSave(page, undefined, { error: "invalid_year", message: "Year must be between 1000 and 2027." });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await referencesPanel(page).getByRole("button", { name: "Add details" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit details" });
  await dialog.getByLabel("Year").fill("999");
  await dialog.getByRole("button", { name: "Save" }).click();

  await expect(dialog.getByRole("alert")).toHaveText("Year must be between 1000 and 2027.");
  await expect(dialog).toBeVisible();
});

test("the References panel prints after the article, without its buttons", async ({ page }) => {
  await mockSampleDocument(page);
  await mockArticle(page, { entries: AUTHOR_YEAR_ENTRIES });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await expect(referencesPanel(page)).toBeVisible();
  await page.emulateMedia({ media: "print" });

  await expect(page.getByLabel("article-editor")).toBeVisible();
  await expect(referencesPanel(page)).toBeVisible();
  await expect(referencesPanel(page)).toContainText("Ng, A. (2019). Other results.");
  await expect(referencesPanel(page).getByText("Missing author or year")).toBeHidden();
  await expect(referencesPanel(page).getByRole("button", { name: "Add details" })).toBeHidden();
  const editorBottom = (await page.getByLabel("article-editor").boundingBox())!.y;
  const panelTop = (await referencesPanel(page).boundingBox())!.y;
  expect(panelTop).toBeGreaterThan(editorBottom);
});


// T013: the rest of the spec's scenarios in the browser.

test("an article generated in author-year style reads names at once", async ({ page }) => {
  await mockSampleDocument(page);
  const state = await mockArticle(page, { content: "", names: {} });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await expect(page.getByLabel("article-editor")).toBeVisible();
  // What Generate answers with: the draft, its markers, and the display
  // data for them, which the page didn't have before.
  state.content = CONTENT;
  state.names = { [DOCUMENT_ID]: "Vaswani & Shazeer, 2017" };
  // The mock draft has a title, so the button reads Regenerate.
  await page.getByRole("button", { name: "Regenerate" }).click();

  await expect(citations(page)).toHaveText(["(Vaswani & Shazeer, 2017, p. 3)", "(source removed, p. 2)"]);
});

test("an accepted suggestion's citation reads in author-year style", async ({ page }) => {
  await mockSampleDocument(page);
  const state = await mockArticle(page, {
    content: "<p>Attention suffices.</p>",
    names: {},
    proposal: { selected_passage: "Attention suffices.", suggestion: "It does, at scale." },
  });
  await page.route(`**/api/articles/${ARTICLE_ID}/proposal/accept`, async (route) => {
    state.proposal = null;
    state.content = `<p>Attention suffices. It does, at scale.${marker(1, DOCUMENT_ID, 4)}</p>`;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: ARTICLE_ID,
        title: "Draft",
        content: state.content,
        updated_at: new Date().toISOString(),
        references: referencesIn(state.content),
        citation_style: "author_year",
        // The accepted text cites a paper the page had no name for yet.
        citation_display: { names: { [DOCUMENT_ID]: "Vaswani & Shazeer, 2017" }, entries: [] },
        evaluation: null,
        pending_proposal: null,
      }),
    });
  });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await page.getByRole("button", { name: "Accept" }).click();

  await expect(citations(page)).toHaveText(["(Vaswani & Shazeer, 2017, p. 4)"]);
});

test("renaming a paper from its menu in the workspace renames its tab", async ({ page }) => {
  await mockSampleDocument(page);
  let title = "Sample Paper";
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
          { id: DOCUMENT_ID, project_id: PROJECT_ID, project_ids: [PROJECT_ID], title, ingestion_status: "ready", last_opened_at: null, authors: null, year: null },
        ],
      }),
    });
  });
  const sent = await mockDetailsSave(page, (body) => {
    title = String(body.title);
  });

  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);
  await expect(page.getByRole("button", { name: "Sample Paper", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Paper actions" }).first().click();
  await page.getByRole("menuitem", { name: "Edit details" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit details" });
  await dialog.getByLabel("Name", { exact: true }).fill("Attention Is All You Need");
  await dialog.getByRole("button", { name: "Save" }).click();

  await expect(page.getByRole("button", { name: "Attention Is All You Need", exact: true })).toBeVisible();
  // Unknown authors stay unknown: only the title was sent.
  expect(sent).toEqual([{ title: "Attention Is All You Need" }]);
});

// T014 (found in the live check): printing from Write printed only the first
// screenful of the article, in the on-screen column, with editor controls.

test("printing shows the whole article, its full title and no controls", async ({ page }) => {
  await mockSampleDocument(page);
  const paragraphs = Array.from({ length: 40 }, (_, i) => `<p>Paragraph ${i + 1} of a long draft about routing.</p>`).join("");
  await mockArticle(page, {
    title: "A very long article title that is much wider than the editor's title field on screen",
    content: `<h2>Overview</h2>${paragraphs}<p>The very last sentence.${marker(1, DOCUMENT_ID, 3)}</p>`,
    entries: AUTHOR_YEAR_ENTRIES,
  });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await expect(citations(page).first()).toBeVisible();
  await page.emulateMedia({ media: "print" });

  const last = page.getByLabel("article-editor").getByText("The very last sentence.");
  // Nothing between the page and the last paragraph may clip it.
  const clippedBy = await last.evaluate((element) => {
    const box = element.getBoundingClientRect();
    for (let node = element.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      const outer = node.getBoundingClientRect();
      if (box.top < outer.top - 1 || box.bottom > outer.bottom + 1) {
        return `${node.tagName.toLowerCase()}.${node.className}`;
      }
    }
    return null;
  });
  expect(clippedBy).toBeNull();

  // The title prints as text, so a long one wraps instead of being cut off.
  await expect(page.getByRole("heading", { name: /A very long article title/ })).toBeVisible();
  await expect(page.getByLabel("article-title")).toBeHidden();
  // Controls don't print: no dropdown (the editor's Heading / font / size,
  // the citation style), and not the action row's heading.
  // (By element: hidden ones leave the accessibility tree, so roles can't find them.)
  const dropdowns = page.locator("select");
  expect(await dropdowns.count()).toBeGreaterThan(0);
  for (const dropdown of await dropdowns.all()) await expect(dropdown).toBeHidden();
  await expect(page.getByRole("heading", { name: "Article", exact: true })).toBeHidden();
  // The article reads as a page, not inside the editor's box.
  const box = await page.getByLabel("article-editor").evaluate((element) => {
    // The bordered, scrolling box around the editor.
    const editorBox = element.closest(".article-editor-shell")!.parentElement!;
    const style = getComputedStyle(editorBox);
    return { border: style.borderTopWidth, background: style.backgroundColor };
  });
  expect(box).toEqual({ border: "0px", background: "rgba(0, 0, 0, 0)" });
  await expect(referencesPanel(page)).toContainText("Ng, A. (2019). Other results.");
});


/** How many times the article was fetched by loading the page: once, or
 * twice under React's development double-mount. */
async function settledFetches(page: Page, state: ArticleState) {
  await page.waitForTimeout(500);
  return state.fetches;
}

// Follow-up: papers whose authors couldn't be looked up earlier are looked
// up again when the article loads, in the background; the page fetches the
// article again to show them.

test("authors looked up after the article loads appear without doing anything", async ({ page }) => {
  await mockSampleDocument(page);
  const state = await mockArticle(page, { names: { [DOCUMENT_ID]: '"Sample Paper," n.d.' }, lookupPending: true });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await expect(citations(page).first()).toHaveText('("Sample Paper," n.d., p. 3)');
  const loads = await settledFetches(page, state);
  // The background lookup finishes on the server.
  state.names = { [DOCUMENT_ID]: "Vaswani & Shazeer, 2017" };
  state.lookupPending = false;

  await expect(citations(page).first()).toHaveText("(Vaswani & Shazeer, 2017, p. 3)", { timeout: 10_000 });
  expect(state.fetches).toBe(loads + 1);
  expect(state.saves).toEqual([]);
});

test("a lookup that never finishes is followed a few times, then left", async ({ page }) => {
  await page.clock.install();
  await mockSampleDocument(page);
  const state = await mockArticle(page, { lookupPending: true });

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await expect(citations(page).first()).toBeVisible();
  const loads = await settledFetches(page, state);
  for (let i = 0; i < 10; i += 1) {
    await page.clock.runFor(3_000);
    await page.waitForTimeout(100); // let each fetch land
  }

  // Five follow-ups, then no more.
  await expect.poll(() => state.fetches).toBe(loads + 5);
  await page.clock.runFor(30_000);
  await page.waitForTimeout(300);
  expect(state.fetches).toBe(loads + 5);
});

test("nothing is fetched again when no lookup is pending", async ({ page }) => {
  await page.clock.install();
  await mockSampleDocument(page);
  const state = await mockArticle(page);

  await page.goto(`/projects/${PROJECT_ID}/write`);
  await expect(citations(page).first()).toBeVisible();
  const loads = await settledFetches(page, state);
  await page.clock.runFor(30_000);
  await page.waitForTimeout(300);

  expect(state.fetches).toBe(loads);
});
