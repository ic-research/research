import path from "path";
import { expect, test, type Page } from "@playwright/test";

import { DOCUMENT_ID, PROJECT_ID, mockSampleDocument } from "./pdfHelpers";

// specs/010-cross-project-search. T008: the workspace deep links that
// search results open — ?tab=notes, ?page=N and ?section=…
const MULTIPAGE_PDF = path.join(__dirname, "..", "fixtures", "multipage.pdf");

async function mockMultipagePaper(page: Page) {
  await page.route(`**/api/documents/${DOCUMENT_ID}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: DOCUMENT_ID,
        project_id: PROJECT_ID,
        project_ids: [PROJECT_ID],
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

/** Answers the navbar search with one group holding `results`. */
async function mockSearch(page: Page, results: object[]) {
  await page.route("**/api/search?**", async (route) => {
    const q = new URL(route.request().url()).searchParams.get("q") ?? "";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        query: q,
        groups: [{ project: { id: PROJECT_ID, title: "Sample project" }, results, more_papers: 0 }],
        meaning: { ran: false, error: null },
      }),
    });
  });
}

const notesTab = (page: Page) => page.getByRole("tab", { name: "Notes" });

test("?tab=notes opens the Notes tab", async ({ page }) => {
  await mockSampleDocument(page);
  await page.goto(`/projects/${PROJECT_ID}?tab=notes`);
  await expect(notesTab(page)).toHaveAttribute("aria-selected", "true");
});

test("a note result opens the Notes tab even from inside the same project", async ({ page }) => {
  await mockSampleDocument(page);
  await mockSearch(page, [
    {
      kind: "note",
      snippet: "remember routing collapse",
      highlights: [[9, 16]],
      match_count: 1,
      document_id: null,
      title: null,
      section: null,
      page: null,
      similarity: null,
    },
  ]);
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);
  await expect(page.getByRole("tab", { name: "Chat" })).toHaveAttribute("aria-selected", "true");

  await page.getByLabel("Search everything").fill("routing");
  await page.getByRole("region", { name: "Search results" }).getByRole("link", { name: /remember routing/ }).click();

  await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT_ID}\\?tab=notes$`));
  await expect(notesTab(page)).toHaveAttribute("aria-selected", "true");
});

test("?page=4 opens the paper at page 4", async ({ page }) => {
  await mockSampleDocument(page);
  await mockMultipagePaper(page);
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}&page=4`);
  await expect(page.getByLabel("Current page")).toHaveValue("4", { timeout: 15000 });
  await expect(page.getByText(/This passage is in/)).toHaveCount(0);
});

test("a page past the end opens the last page, and a nonsense page the first", async ({ page }) => {
  await mockSampleDocument(page);
  await mockMultipagePaper(page);
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}&page=99`);
  await expect(page.getByLabel("Current page")).toHaveValue("5", { timeout: 15000 });

  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}&page=abc`);
  await expect(page.getByLabel("Current page")).toHaveValue("1", { timeout: 15000 });
});

test("a passage whose page wasn't found names its section until dismissed", async ({ page }) => {
  await mockSampleDocument(page);
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}&section=${encodeURIComponent("2.1. Setup")}`);

  const note = page.getByRole("status").filter({ hasText: "This passage is in" });
  await expect(note).toContainText("2.1. Setup");
  await note.getByRole("button", { name: "Dismiss" }).click();
  await expect(note).toHaveCount(0);
});

test("the section note belongs to its paper and yields to a found page", async ({ page }) => {
  await mockSampleDocument(page);
  const other = "99999999-9999-9999-9999-999999999999";
  // Section for a paper that isn't the one open: no note.
  await page.goto(`/projects/${PROJECT_ID}?paper=${other}&section=Results`);
  // Wait for the (fallback) paper to be open before asserting no note:
  // "count is 0" would otherwise pass before anything had rendered.
  await expect(page.getByLabel("Current page")).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(/This passage is in/)).toHaveCount(0);
  // A page was found: the jump is enough, no note.
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}&page=1&section=Results`);
  await expect(page.getByLabel("Current page")).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(/This passage is in/)).toHaveCount(0);
});

// T009: the navbar search box (API mocked). Every request is recorded, so
// "typing never asks for meaning search" and "a stale response never
// wins" are asserted from what was actually sent.
const OTHER_PROJECT_ID = "00000000-0000-0000-0000-000000000002";

type Result = Record<string, unknown>;

function result(kind: string, fields: Result = {}): Result {
  return {
    kind,
    snippet: "",
    highlights: [],
    match_count: null,
    document_id: null,
    title: null,
    section: null,
    page: null,
    similarity: null,
    ...fields,
  };
}

// Papers and passages are the library's (specs/014-paper-library): one group
// with no project, after the projects' groups it outranks or not.
const wordGroups = [
  {
    project: { id: PROJECT_ID, title: "Sample project" },
    results: [
      result("project", { snippet: "Routing studies", highlights: [[0, 7]], match_count: 1 }),
      result("draft", { snippet: "On routing", highlights: [[3, 10]], match_count: 2, title: "Draft" }),
    ],
    more_papers: 0,
  },
  {
    project: null,
    results: [
      result("paper", {
        snippet: "Expert routing at scale",
        highlights: [[7, 14]],
        match_count: 1,
        document_id: DOCUMENT_ID,
        title: "Expert routing at scale",
      }),
    ],
    more_papers: 2,
  },
  {
    project: { id: OTHER_PROJECT_ID, title: "Second project" },
    results: [result("note", { snippet: "remember routing", highlights: [[9, 16]], match_count: 1 })],
    more_papers: 0,
  },
];

const passage = (fields: Result = {}) =>
  result("passage", {
    snippet: "Routing collapse happens when a few experts receive almost every token.",
    document_id: DOCUMENT_ID,
    title: "Sample Paper",
    section: "2.3. Load balancing",
    page: 4,
    similarity: 0.71,
    ...fields,
  });

interface SentSearch {
  q: string;
  meaning: boolean;
}

/** `respond` decides each answer from the query and the meaning flag. */
async function mockSearchBox(
  page: Page,
  respond: (q: string, meaning: boolean) => { groups: object[]; meaning?: object; delayMs?: number },
) {
  const sent: SentSearch[] = [];
  await page.route("**/api/search?**", async (route) => {
    const url = new URL(route.request().url());
    const q = url.searchParams.get("q") ?? "";
    const meaning = url.searchParams.get("meaning") === "true";
    sent.push({ q, meaning });
    const answer = respond(q, meaning);
    if (answer.delayMs) await new Promise((resolve) => setTimeout(resolve, answer.delayMs));
    try {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          query: q,
          groups: answer.groups,
          meaning: answer.meaning ?? { ran: meaning, error: null },
        }),
      });
    } catch {
      // The search box aborted this request: a newer one replaced it.
    }
  });
  return sent;
}

const panel = (page: Page) => page.getByRole("region", { name: "Search results" });
const box = (page: Page) => page.getByLabel("Search everything");

test("typing shows word matches grouped by project, highlighted, without meaning search", async ({ page }) => {
  await mockSampleDocument(page);
  const sent = await mockSearchBox(page, () => ({ groups: wordGroups }));
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);

  await box(page).fill("routing"); // one input event: exactly one debounced request

  await expect(panel(page).getByRole("region", { name: "Sample project" })).toBeVisible();
  await expect(panel(page).getByRole("region", { name: "Second project" })).toBeVisible();
  await expect(panel(page).getByRole("region", { name: "Library" })).toBeVisible();
  await expect(panel(page).locator("mark").first()).toHaveText(/routing/i);
  await expect(panel(page).getByText("+2 more papers in your library")).toBeVisible();
  await expect(panel(page).getByText(/Press\s*Enter\s*to also search passages/)).toBeVisible();
  expect(sent).toEqual([{ q: "routing", meaning: false }]);
});

test("typing is debounced and never asks for meaning search", async ({ page }) => {
  await mockSampleDocument(page);
  const sent = await mockSearchBox(page, () => ({ groups: wordGroups }));
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);

  await box(page).pressSequentially("routing collapse");

  await expect.poll(() => sent.at(-1)?.q).toBe("routing collapse");
  // Fewer requests than keystrokes (a request per keystroke would be no
  // debounce). Not "exactly one": under load a pause between keystrokes
  // can legitimately outlast the debounce.
  expect(sent.length).toBeLessThan("routing collapse".length / 2);
  expect(sent.every((request) => request.meaning === false)).toBe(true);
});

test("a single character searches nothing", async ({ page }) => {
  await mockSampleDocument(page);
  const sent = await mockSearchBox(page, () => ({ groups: wordGroups }));
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);

  await box(page).fill("r");
  await expect(panel(page).getByText("Type at least 2 characters.")).toBeVisible();
  await page.waitForTimeout(600); // well past the debounce
  expect(sent).toEqual([]);
});

test("Enter adds passages with their page and section", async ({ page }) => {
  await mockSampleDocument(page);
  const sent = await mockSearchBox(page, (_q, meaning) => ({
    groups: meaning
      ? [{ ...wordGroups[0], results: [...wordGroups[0].results, passage()] }, wordGroups[1]]
      : wordGroups,
  }));
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);

  await box(page).fill("routing");
  await expect(panel(page).getByRole("region", { name: "Sample project" })).toBeVisible();
  await box(page).press("Enter");

  const hit = panel(page).locator('[data-kind="passage"]');
  await expect(hit).toContainText("p. 4 · 2.3. Load balancing");
  await expect(hit).toContainText("Routing collapse happens");
  await expect(panel(page).getByText("Passages are ranked by closeness in meaning.")).toBeVisible();
  expect(sent.at(-1)).toEqual({ q: "routing", meaning: true });
});

test("editing the query hides passages until Enter is pressed again", async ({ page }) => {
  await mockSampleDocument(page);
  await mockSearchBox(page, (q, meaning) => ({
    groups: meaning ? [{ ...wordGroups[0], results: [passage()] }] : wordGroups,
    // The edited query's word results are slow, so the passages must go the
    // moment the text changes, not only once new results arrive.
    delayMs: q === "routing collapse" ? 2000 : 0,
  }));
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);

  await box(page).fill("routing");
  await box(page).press("Enter");
  await expect(panel(page).locator('[data-kind="passage"]')).toBeVisible();

  await box(page).fill("routing collapse");
  await expect(panel(page).locator('[data-kind="passage"]')).toHaveCount(0, { timeout: 1000 });
  await expect(panel(page).getByText(/Press\s*Enter\s*to also search passages/)).toBeVisible();
});

test("when meaning search is unavailable the word matches stay, with the reason", async ({ page }) => {
  await mockSampleDocument(page);
  const reason = "Meaning search needs an embedding API key. Add one in Settings.";
  await mockSearchBox(page, (_q, meaning) => ({
    groups: wordGroups,
    meaning: meaning ? { ran: false, error: { code: "no_embedding_key", message: reason } } : undefined,
  }));
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);

  await box(page).fill("routing");
  await box(page).press("Enter");

  await expect(panel(page).getByText(reason)).toBeVisible();
  await expect(panel(page).getByRole("region", { name: "Sample project" })).toBeVisible();
});

test("a meaning search that finds nothing close says so", async ({ page }) => {
  await mockSampleDocument(page);
  await mockSearchBox(page, (_q, meaning) => ({ groups: meaning ? [] : [] }));
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);

  await box(page).fill("diffusion models");
  await expect(panel(page).getByText(/No matches for .diffusion models. in titles, notes or drafts\./)).toBeVisible();
  await box(page).press("Enter");
  await expect(panel(page).getByText("No passages close in meaning.")).toBeVisible();
});

test("a slow older search never replaces newer results", async ({ page }) => {
  await mockSampleDocument(page);
  const sent = await mockSearchBox(page, (q) =>
    q === "rout"
      ? { groups: [{ project: { id: OTHER_PROJECT_ID, title: "Stale project" }, results: [result("project", { snippet: "Stale project" })], more_papers: 0 }], delayMs: 1500 }
      : { groups: wordGroups },
  );
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);

  await box(page).fill("rout");
  await expect.poll(() => sent.length).toBe(1); // "rout" was sent and is slow
  await box(page).fill("routing");
  await expect(panel(page).getByRole("region", { name: "Sample project" })).toBeVisible();

  await page.waitForTimeout(1800); // past the slow response
  await expect(panel(page).getByText("Stale project")).toHaveCount(0);
  await expect(panel(page).getByRole("region", { name: "Sample project" })).toBeVisible();
});

test("a slow meaning search is replaced by typing on", async ({ page }) => {
  await mockSampleDocument(page);
  await mockSearchBox(page, (_q, meaning) =>
    meaning ? { groups: [{ ...wordGroups[0], results: [passage()] }], delayMs: 1500 } : { groups: wordGroups },
  );
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);

  await box(page).fill("routing");
  await box(page).press("Enter");
  await expect(panel(page).getByText("Searching passages…")).toBeVisible();
  await box(page).fill("routing collapse");

  await page.waitForTimeout(1800);
  await expect(panel(page).locator('[data-kind="passage"]')).toHaveCount(0);
  await expect(panel(page).getByText("Searching passages…")).toHaveCount(0);
});

test.describe("each result opens the right place", () => {
  async function openResult(page: Page, groups: object[], kind: string) {
    await mockSearchBox(page, () => ({ groups }));
    await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);
    await box(page).fill("routing");
    // Passages only appear for a query Enter was pressed on.
    if (kind === "passage") await box(page).press("Enter");
    await panel(page).locator(`[data-kind="${kind}"]`).first().click();
    await expect(panel(page)).toHaveCount(0); // choosing a result closes the panel
  }

  test("a project", async ({ page }) => {
    await mockSampleDocument(page);
    await openResult(page, wordGroups, "project");
    await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT_ID}$`));
  });

  test("a paper opens its library screen", async ({ page }) => {
    await mockSampleDocument(page);
    await openResult(page, wordGroups, "paper");
    await expect(page).toHaveURL(new RegExp(`/library/${DOCUMENT_ID}$`));
    await expect(page.getByRole("complementary", { name: "About this paper" })).toBeVisible();
  });

  test("a draft", async ({ page }) => {
    await mockSampleDocument(page);
    await openResult(page, wordGroups, "draft");
    await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT_ID}/write$`));
  });

  test("a note, in another project", async ({ page }) => {
    await mockSampleDocument(page);
    await openResult(page, wordGroups, "note");
    await expect(page).toHaveURL(new RegExp(`/projects/${OTHER_PROJECT_ID}\\?tab=notes$`));
  });

  test("a passage opens its paper at its page", async ({ page }) => {
    await mockSampleDocument(page);
    await mockMultipagePaper(page);
    await openResult(page, [{ project: null, results: [passage()], more_papers: 0 }], "passage");
    // On the paper's library screen (specs/014-paper-library, T014).
    await expect(page).toHaveURL(new RegExp(`/library/${DOCUMENT_ID}\\?page=4`));
    await expect(page.getByLabel("Current page")).toHaveValue("4", { timeout: 15000 });
  });

  test("a passage whose page wasn't found shows its section", async ({ page }) => {
    await mockSampleDocument(page);
    await openResult(
      page,
      [{ project: null, results: [passage({ page: null })], more_papers: 0 }],
      "passage",
    );
    await expect(page.getByRole("status").filter({ hasText: "This passage is in" })).toContainText("2.3. Load balancing");
  });
});

test("Esc closes the panel and keeps the query", async ({ page }) => {
  await mockSampleDocument(page);
  await mockSearchBox(page, () => ({ groups: wordGroups }));
  await page.goto(`/projects/${PROJECT_ID}?paper=${DOCUMENT_ID}`);

  await box(page).fill("routing");
  await expect(panel(page)).toBeVisible();
  await box(page).press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(box(page)).toHaveValue("routing");

  await box(page).focus();
  await expect(panel(page).getByRole("region", { name: "Sample project" })).toBeVisible();
});
