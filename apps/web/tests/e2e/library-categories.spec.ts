import { expect, test, type Page } from "@playwright/test";

import {
  ATTENTION,
  BINARY,
  FAILED,
  PROCESSING,
  PROJECT_A,
  PROJECT_B,
  QUANTIZATION,
  READING_LIST,
  SCHRODINGER,
  TERNARY,
  filed,
  mockLibrary,
  sampleCategories,
  samplePapers,
} from "./libraryMocks";

// specs/014-paper-library, User Story 3 (T011): categories and subcategories.

const rows = (page: Page) => page.getByTestId("library-paper");
const titles = (page: Page) => rows(page).locator("a > span:first-child");
const column = (page: Page) => page.getByRole("navigation", { name: "Categories" });
const item = (page: Page, name: string) =>
  column(page)
    .getByTestId("category-item")
    .filter({ has: page.getByRole("button", { name: new RegExp(`^${name}`) }) });

function filedSample() {
  return filed(samplePapers(), {
    [ATTENTION]: [TERNARY, READING_LIST],
    [SCHRODINGER]: [QUANTIZATION],
    [PROCESSING]: [BINARY],
  });
}

async function openLibrary(page: Page, papers = filedSample(), categories = sampleCategories()) {
  const library = await mockLibrary(page, papers, categories);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/library");
  await expect(rows(page).first()).toBeVisible();
  return library;
}

async function categoryMenu(page: Page, name: string) {
  await item(page, name).hover();
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
}

test("the column lists the tree with counts, subcategories counted once", async ({ page }) => {
  await openLibrary(page);
  const labels = await column(page).getByRole("button", { name: /\d+$/ }).allInnerTexts();
  expect(labels.map((label) => label.replace(/\s+/g, " ").trim())).toEqual([
    "All papers 4",
    "Unfiled 1",
    "Quantization 3",
    "Binary 1",
    "Ternary 1",
    "Reading list 1",
  ]);
});

test("choosing a category lists its papers and its subcategories'", async ({ page }) => {
  await openLibrary(page);

  await column(page)
    .getByRole("button", { name: /^Quantization/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`category=${QUANTIZATION}`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Quantization");
  await expect(page.getByText("3 papers", { exact: true })).toBeVisible();
  await expect(titles(page)).toHaveText([
    /^CAT-Q/,
    "Quantisierung als Eigenwertproblem",
    "Attention Is All You Need",
  ]);

  await column(page)
    .getByRole("button", { name: /^Ternary/ })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Quantization › Ternary");
  await expect(titles(page)).toHaveText(["Attention Is All You Need"]);

  await column(page)
    .getByRole("button", { name: /^Unfiled/ })
    .click();
  await expect(titles(page)).toHaveText(["scan-0042"]);

  // The choice survives a reload, being in the URL.
  await column(page)
    .getByRole("button", { name: /^Reading list/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`category=${READING_LIST}`));
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Reading list");
  await expect(titles(page)).toHaveText(["Attention Is All You Need"]);
  await column(page)
    .getByRole("button", { name: /^All papers/ })
    .click();
  await expect(rows(page)).toHaveCount(4);
});

test("a row shows its categories as chips", async ({ page }) => {
  await openLibrary(page);
  const attention = rows(page).filter({ hasText: "Attention Is All You Need" });
  const chips = attention.getByTestId("paper-categories").locator("span");
  await expect(chips).toHaveText(["Ternary", "Reading list"]);
  await expect(chips.first()).toHaveAttribute("title", "Quantization › Ternary");
  await expect(
    rows(page).filter({ hasText: "scan-0042" }).getByTestId("paper-categories"),
  ).toHaveCount(0);
});

test("categories and subcategories are created in place", async ({ page }) => {
  const library = await openLibrary(page);

  await column(page).getByRole("button", { name: "New category" }).click();
  await page.getByRole("textbox", { name: "New category" }).fill("Pruning");
  await page.keyboard.press("Enter");
  await expect(column(page).getByRole("button", { name: /^Pruning/ })).toBeVisible();

  await categoryMenu(page, "Pruning");
  await page.getByRole("menuitem", { name: "New subcategory" }).click();
  await page.getByRole("textbox", { name: "New subcategory in Pruning" }).fill("Structured");
  await page.keyboard.press("Enter");
  await expect(
    column(page)
      .getByRole("list", { name: "Pruning subcategories" })
      .getByRole("button", { name: /^Structured/ }),
  ).toBeVisible();

  const pruning = library.categories.find((c) => c.name === "Pruning")!;
  expect(library.categories.find((c) => c.name === "Structured")?.parent_id).toBe(pruning.id);
  // A subcategory can't hold subcategories: its menu doesn't offer it.
  await categoryMenu(page, "Structured");
  await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "New subcategory" })).toHaveCount(0);
});

test("a name already used beside it is refused, and Escape gives up", async ({ page }) => {
  const library = await openLibrary(page);

  await column(page).getByRole("button", { name: "New category" }).click();
  const field = page.getByRole("textbox", { name: "New category" });
  await field.fill("quantization");
  await page.keyboard.press("Enter");
  await expect(column(page).getByRole("alert")).toHaveText(
    "There's already a category called “quantization”.",
  );
  await expect(field).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  expect(library.categories).toHaveLength(4);
});

test("renaming in place changes it everywhere", async ({ page }) => {
  await openLibrary(page);

  await categoryMenu(page, "Ternary");
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const field = page.getByRole("textbox", { name: "Rename Ternary" });
  await expect(field).toHaveValue("Ternary");
  await field.fill("Ternary weights");
  await page.keyboard.press("Enter");

  await expect(column(page).getByRole("button", { name: /^Ternary weights/ })).toBeVisible();
  const attention = rows(page).filter({ hasText: "Attention Is All You Need" });
  await expect(attention.getByTestId("paper-categories")).toContainText("Ternary weights");
});

test("deleting a subcategory needs no confirmation and keeps its papers", async ({ page }) => {
  const library = await openLibrary(page);

  await categoryMenu(page, "Ternary");
  await page.getByRole("menuitem", { name: "Delete" }).click();

  await expect(
    page.getByText("Deleted “Ternary”. Its papers are still in your library."),
  ).toBeVisible();
  await expect(column(page).getByRole("button", { name: /^Ternary/ })).toHaveCount(0);
  await expect(rows(page)).toHaveCount(4);
  expect(library.requests).toContain(`DELETE /api/categories/${TERNARY}`);
});

test("deleting a category with subcategories asks first", async ({ page }) => {
  const library = await openLibrary(page);
  await column(page)
    .getByRole("button", { name: /^Binary/ })
    .click();

  await categoryMenu(page, "Quantization");
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete category" });
  await expect(dialog).toContainText(
    "Quantization and its 2 subcategories (Binary, Ternary) are deleted.",
  );
  await expect(dialog.getByRole("button", { name: "Keep" })).toBeFocused();
  await dialog.getByRole("button", { name: "Keep" }).click();
  expect(library.requests.filter((r) => r.startsWith("DELETE"))).toEqual([]);

  await categoryMenu(page, "Quantization");
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page
    .getByRole("dialog", { name: "Delete category" })
    .getByRole("button", { name: "Delete" })
    .click();

  await expect(
    column(page).getByRole("button", { name: /^(Quantization|Binary|Ternary)/ }),
  ).toHaveCount(0);
  // Binary was showing: the list falls back to every paper.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Library");
  // And the address no longer names it.
  await expect(page).not.toHaveURL(/category=/);
  await expect(rows(page)).toHaveCount(4);
  await expect(column(page).getByRole("button", { name: /^Unfiled/ })).toContainText("3");
});

test("a paper's Categories… is a checklist of the tree", async ({ page }) => {
  const library = await openLibrary(page);
  const failed = rows(page).filter({ hasText: "scan-0042" });

  await failed.hover();
  await failed.getByRole("button", { name: "Actions for scan-0042" }).click();
  await page.getByRole("menuitem", { name: "Categories…" }).click();
  const boxes = page.getByRole("menuitemcheckbox");
  await expect(boxes).toHaveText(["Quantization", "Binary", "Ternary", "Reading list"]);
  await expect(boxes.first()).toBeFocused();

  await page.getByRole("menuitemcheckbox", { name: "Ternary" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Reading list" }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: "Ternary" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect
    .poll(() => library.papers.find((p) => p.id === FAILED)?.category_ids)
    .toEqual([TERNARY, READING_LIST]);
  await page.keyboard.press("Escape");

  await expect(failed.getByTestId("paper-categories").locator("span")).toHaveText([
    "Ternary",
    "Reading list",
  ]);
  await expect(column(page).getByRole("button", { name: /^Unfiled/ })).toContainText("0");

  await failed.hover();
  await failed.getByRole("button", { name: "Actions for scan-0042" }).click();
  await page.getByRole("menuitem", { name: "Categories…" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Ternary" }).click();
  await expect
    .poll(() => library.papers.find((p) => p.id === FAILED)?.category_ids)
    .toEqual([READING_LIST]);
});

test("selected papers are added to a category from the header", async ({ page }) => {
  const library = await openLibrary(page);

  await page.getByRole("checkbox", { name: "Select scan-0042" }).check();
  await page.getByRole("checkbox", { name: "Select Quantisierung als Eigenwertproblem" }).check();
  const bar = page.getByRole("toolbar", { name: "Selected papers" });
  await expect(bar).toContainText("2 selected");
  await expect(page.getByRole("searchbox", { name: "Search the library" })).toHaveCount(0);

  await bar.getByRole("button", { name: "Add to category" }).click();
  await page.getByRole("menuitem", { name: "Reading list" }).click();

  await expect(page.getByText("Added 2 papers to “Reading list”.")).toBeVisible();
  expect(library.requests).toContain(
    `POST /api/categories/${READING_LIST}/papers {"document_ids":["${FAILED}","${SCHRODINGER}"]}`,
  );
  await expect(column(page).getByRole("button", { name: /^Reading list/ })).toContainText("3");

  await bar.getByRole("button", { name: "Clear selection" }).click();
  await expect(bar).toHaveCount(0);
  await expect(page.getByRole("searchbox", { name: "Search the library" })).toBeVisible();
});

test("papers dragged onto a category are added to it", async ({ page }) => {
  const library = await openLibrary(page);

  // One paper.
  await rows(page).filter({ hasText: "scan-0042" }).dragTo(item(page, "Binary"));
  await expect(page.getByText("Added 1 paper to “Binary”.")).toBeVisible();
  expect(library.requests).toContain(
    `POST /api/categories/${BINARY}/papers {"document_ids":["${FAILED}"]}`,
  );

  // A selected paper carries the selection with it.
  await page.getByRole("checkbox", { name: "Select Attention Is All You Need" }).check();
  await page.getByRole("checkbox", { name: "Select Quantisierung als Eigenwertproblem" }).check();
  await rows(page)
    .filter({ hasText: "Attention Is All You Need" })
    .dragTo(item(page, "Reading list"));
  await expect(page.getByText("Added 2 papers to “Reading list”.")).toBeVisible();
  expect(library.requests).toContain(
    `POST /api/categories/${READING_LIST}/papers {"document_ids":["${SCHRODINGER}","${ATTENTION}"]}`,
  );
});

test("an empty category says how to fill it", async ({ page }) => {
  await openLibrary(page, samplePapers());
  await column(page)
    .getByRole("button", { name: /^Ternary/ })
    .click();
  await expect(page.getByText("No papers in “Ternary” yet.")).toBeVisible();
  await expect(page.getByText(/Drag papers onto it in the side column/)).toBeVisible();
  await page.getByRole("button", { name: "Show all papers" }).click();
  await expect(rows(page)).toHaveCount(4);
});

test("with no categories, the column says what they're for", async ({ page }) => {
  await openLibrary(page, samplePapers(), []);
  await expect(column(page)).toContainText(
    "Group papers into categories, and categories into subcategories.",
  );
  await column(page).getByRole("button", { name: "New category", exact: true }).last().click();
  await expect(page.getByRole("textbox", { name: "New category" })).toBeFocused();
});

test("on a narrow screen the column opens from the header", async ({ page }) => {
  await mockLibrary(page, filedSample(), sampleCategories());
  await page.setViewportSize({ width: 820, height: 900 });
  await page.goto("/library");
  await expect(rows(page).first()).toBeVisible();
  await expect(column(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Category: All papers" }).click();
  await column(page)
    .getByRole("button", { name: /^Reading list/ })
    .click();
  await expect(column(page)).toHaveCount(0);
  await expect(titles(page)).toHaveText(["Attention Is All You Need"]);
  await expect(page.getByRole("button", { name: "Category: Reading list" })).toBeVisible();
});

test("selected papers are added to a project from the header", async ({ page }) => {
  // T017: Attention is in both projects, Schrödinger's paper in Reading group.
  const library = await openLibrary(page);

  await page.getByRole("checkbox", { name: "Select Attention Is All You Need" }).check();
  await page.getByRole("checkbox", { name: "Select Quantisierung als Eigenwertproblem" }).check();
  const bar = page.getByRole("toolbar", { name: "Selected papers" });
  await bar.getByRole("button", { name: "Add to project" }).click();
  const list = page.getByRole("menu", { name: "Add to project" });
  // Not every selected paper is in CAT-Q, so it can be chosen; both are in Reading group.
  await expect(list.getByRole("menuitem", { name: "Reading group" })).toBeDisabled();
  await list.getByRole("menuitem", { name: "CAT-Q" }).click();

  await expect(page.getByText("Added 2 papers to “CAT-Q”.")).toBeVisible();
  expect(library.projectAdds).toEqual([[PROJECT_A, [SCHRODINGER, ATTENTION]]]);
  expect(PROJECT_B).toBeTruthy();
});
