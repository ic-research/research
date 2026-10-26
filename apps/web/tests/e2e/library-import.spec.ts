import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { READING_LIST, mockLibrary, sampleCategories } from "./libraryMocks";

// specs/015-reference-manager-import, T007: the import page, with a real
// folder chosen through the file input and the import API mocked.

const IMPORT_ID = "eeeeeeee-0000-4000-8000-000000000001";
const ATTENTION_PDF = "My Library/files/12/Vaswani et al. - 2017 - Attention Is All You Need.pdf";
const RESNET_PDF = "My Library/files/15/He et al. - 2016 - Deep Residual Learning.pdf";
const BIB = "@article{vaswani, title={Attention Is All You Need}}\n";

/** A Zotero export folder on disk: the export, its PDFs, and a snapshot
 * that isn't a PDF. Returns the folder and each file's bytes by path. */
function zoteroFolder(files: Record<string, string> = {}): {
  folder: string;
  bytes: Record<string, Buffer>;
} {
  const root = mkdtempSync(join(tmpdir(), "ic-import-"));
  const contents: Record<string, string> = {
    "My Library/My Library.bib": BIB,
    [ATTENTION_PDF]: "%PDF-1.4 attention",
    [RESNET_PDF]: "%PDF-1.4 resnet",
    "My Library/files/13/Snapshot.html": "<html></html>",
    ...files,
  };
  const bytes: Record<string, Buffer> = {};
  for (const [path, text] of Object.entries(contents)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
    bytes[path] = Buffer.from(text);
  }
  return { folder: join(root, "My Library"), bytes };
}

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

function summary(overrides: Record<string, unknown> = {}) {
  return {
    id: IMPORT_ID,
    source_name: "My Library.bib",
    format: "bibtex",
    status: "summarised",
    counts: {
      entries: 6,
      export_pdf: 2,
      find_online: 1,
      matches_library: 1,
      matches_entry: 0,
      cannot_import: 2,
    },
    to_process: 3,
    categories: [
      { name: "Tags", parent: null, exists: false, papers: 2 },
      { name: "transformers", parent: "Tags", exists: false, papers: 1 },
      { name: "vision", parent: "Tags", exists: false, papers: 1 },
      { name: "Reading list", parent: null, exists: true, papers: 1 },
    ],
    folded: [],
    has_folders: false,
    unfiled_entries: 4,
    cannot_import: [
      {
        id: "e1",
        position: 3,
        title: "WHO Guidelines on Physical Activity",
        plan: "cannot_import",
        plan_reason: "No PDF in the export, and no DOI or arXiv ID to find one.",
        outcome: "pending",
        outcome_reason: null,
        document_id: null,
        doi: null,
        arxiv_id: null,
      },
      {
        id: "e2",
        position: 5,
        title: null,
        plan: "cannot_import",
        plan_reason: "This BibTeX entry couldn't be read.",
        outcome: "pending",
        outcome_reason: null,
        document_id: null,
        doi: null,
        arxiv_id: null,
      },
    ],
    needed_files: [ATTENTION_PDF, RESNET_PDF],
    ...overrides,
  };
}

interface ImportMock {
  exportNames: string[];
  manifests: { path: string; size: number; sha256: string }[][];
  uploads: string[];
  starts: unknown[];
  cancels: number;
}

/** POST /api/imports answers `body` (or a refusal); uploads, start and
 * cancel are recorded. `failUpload(path)` refuses or drops one upload. */
async function mockImports(
  page: Page,
  body: Record<string, unknown> | { status: number; error: string; message: string } = summary(),
  failUpload: (path: string, attempt: number) => "refuse" | "drop" | null = () => null,
): Promise<ImportMock> {
  const state: ImportMock = { exportNames: [], manifests: [], uploads: [], starts: [], cancels: 0 };
  const attempts: Record<string, number> = {};
  const json = (value: unknown, status = 200) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify(value),
  });
  await page.route("**/api/imports", async (route) => {
    const form = route.request().postData() ?? "";
    state.exportNames.push(/name="export"; filename="([^"]+)"/.exec(form)?.[1] ?? "");
    const manifest = /name="manifest"\r\n\r\n(.*)\r\n/.exec(form)?.[1] ?? "[]";
    state.manifests.push(JSON.parse(manifest));
    if ("error" in body) return route.fulfill(json(body, body.status as number));
    return route.fulfill(json(body, 201));
  });
  await page.route(`**/api/imports/${IMPORT_ID}/files`, async (route) => {
    const form = route.request().postData() ?? "";
    const path = /name="path"\r\n\r\n(.*)\r\n/.exec(form)?.[1] ?? "";
    attempts[path] = (attempts[path] ?? 0) + 1;
    const failure = failUpload(path, attempts[path]);
    if (failure === "drop") return route.abort("connectionrefused");
    if (failure === "refuse") {
      return route.fulfill(
        json(
          { error: "file_changed", message: "This PDF isn't the one listed: the folder changed." },
          422,
        ),
      );
    }
    state.uploads.push(path);
    return route.fulfill(json({ path, remaining: 0 }));
  });
  await page.route(`**/api/imports/${IMPORT_ID}/start`, async (route) => {
    state.starts.push(route.request().postDataJSON());
    return route.fulfill(json({ ...summary(), status: "running" }));
  });
  await page.route(`**/api/imports/${IMPORT_ID}/cancel`, async (route) => {
    state.cancels += 1;
    return route.fulfill(json({ ...summary(), status: "cancelled" }));
  });
  return state;
}

const folderInput = (page: Page) => page.locator("input[type=file][webkitdirectory]");
const fileInput = (page: Page) => page.locator("input[type=file]:not([webkitdirectory])");

test("a Zotero folder is read, summarised, uploaded and started", async ({ page }) => {
  await mockLibrary(page);
  const imports = await mockImports(page);
  const { folder, bytes } = zoteroFolder();
  await page.goto("/library/import");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Library › Import from Zotero or Mendeley",
  );

  await folderInput(page).setInputFiles(folder);

  // Only the PDFs are listed, by their path in the folder, with their SHA-256.
  await expect(page.getByRole("heading", { name: "6 entries in My Library.bib" })).toBeVisible();
  expect(imports.exportNames).toEqual(["My Library.bib"]);
  expect(imports.manifests[0].sort((a, b) => a.path.localeCompare(b.path))).toEqual(
    [ATTENTION_PDF, RESNET_PDF].map((path) => ({
      path,
      size: bytes[path].length,
      sha256: sha256(bytes[path]),
    })),
  );
  await expect(page.getByText("BibTeX export · nothing has been added yet")).toBeVisible();

  // What happens to each entry; no row for a plan no entry has.
  const plan = page.locator("dl").first();
  await expect(plan.locator("dt > span:first-child")).toHaveText([
    "Added from the export’s PDFs",
    "Looked for online",
    "Already in your library",
    "Can’t be imported",
  ]);
  await expect(plan.locator("dd")).toHaveText(["2", "1", "1", "2"]);
  await expect(page.getByText("Up to 3 new papers will be read and embedded")).toBeVisible();

  // Categories made and reused, with tags under Tags.
  const categories = page.getByRole("list", { name: "Categories" });
  await expect(categories).toContainText("transformers");
  await expect(categories.locator("li", { hasText: "Reading list" })).not.toContainText("New");
  await expect(
    page.getByText("3 categories will be made; 1 already in your library will be used."),
  ).toBeVisible();

  // No folders: kept together under the export's name by default.
  await expect(page.getByRole("radio", { name: "A new category" })).toBeChecked();
  await expect(page.getByLabel("New category name")).toHaveValue("My Library");

  // What can't be imported, with the reason.
  await page.getByText("2 entries can’t be imported").click();
  await expect(
    page.getByText("No PDF in the export, and no DOI or arXiv ID to find one."),
  ).toBeVisible();
  await expect(page.getByText("Untitled entry 6")).toBeVisible();

  await expect(page.getByText(/upload from this page, so keep it open/)).toBeVisible();
  await page.getByRole("button", { name: "Upload 2 PDFs and import" }).click();

  await expect(page).toHaveURL(/\/library$/);
  expect(imports.uploads.sort()).toEqual([ATTENTION_PDF, RESNET_PDF]);
  expect(imports.starts).toEqual([{ unfiled_target: { new_category: "My Library" } }]);
  await expect(page.getByText("Importing from “My Library.bib”.")).toBeVisible();
});

test("only the PDFs the import needs are uploaded", async ({ page }) => {
  await mockLibrary(page);
  // ResNet's paper is already in the library: its PDF stays here.
  const imports = await mockImports(page, summary({ needed_files: [ATTENTION_PDF] }));
  await page.goto("/library/import");
  await folderInput(page).setInputFiles(zoteroFolder().folder);

  await page.getByRole("button", { name: "Upload 1 PDF and import" }).click();
  await expect(page).toHaveURL(/\/library$/);
  expect(imports.uploads).toEqual([ATTENTION_PDF]);
});

test("entries without a folder can go to an existing category, or stay unfiled", async ({
  page,
}) => {
  await mockLibrary(page, undefined, sampleCategories());
  const imports = await mockImports(page, summary({ needed_files: [] }));
  await page.goto("/library/import");
  await folderInput(page).setInputFiles(zoteroFolder().folder);

  await page.getByRole("radio", { name: "A category in your library" }).check();
  const start = page.getByRole("button", { name: "Import 4 entries" });
  // Not until one is chosen.
  await expect(start).toBeDisabled();
  await page.getByLabel("Category", { exact: true }).selectOption({ label: "Reading list" });
  await start.click();
  await expect(page).toHaveURL(/\/library$/);
  expect(imports.starts).toEqual([{ unfiled_target: { category_id: READING_LIST } }]);
});

test("an export with folders leaves its unfiled entries unfiled", async ({ page }) => {
  await mockLibrary(page);
  const imports = await mockImports(
    page,
    summary({
      format: "zotero_rdf",
      source_name: "My Library.rdf",
      has_folders: true,
      unfiled_entries: 1,
      needed_files: [],
      folded: [{ path: ["Quantization", "Ternary", "2024"], into: ["Quantization", "Ternary"] }],
    }),
  );
  await page.goto("/library/import");
  await folderInput(page).setInputFiles(zoteroFolder().folder);

  await expect(page.getByText("Zotero RDF export")).toBeVisible();
  await expect(
    page.getByText("Quantization › Ternary › 2024 into Quantization › Ternary"),
  ).toBeVisible();
  await expect(page.getByRole("group", { name: "1 entry in no folder" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Leave them unfiled" })).toBeChecked();
  await page.getByRole("button", { name: "Import 4 entries" }).click();
  await expect(page).toHaveURL(/\/library$/);
  expect(imports.starts).toEqual([{ unfiled_target: null }]);
});

test("an export file alone is summarised without PDFs, and says so", async ({ page }) => {
  await mockLibrary(page);
  const imports = await mockImports(page, summary({ needed_files: [] }));
  await page.goto("/library/import");

  await fileInput(page).setInputFiles({
    name: "mendeley.bib",
    mimeType: "text/plain",
    buffer: Buffer.from(BIB),
  });

  await expect(page.getByRole("heading", { name: "6 entries in My Library.bib" })).toBeVisible();
  expect(imports.manifests).toEqual([[]]);
  await expect(page.getByText("Only the file was chosen, so no PDFs come with it.")).toBeVisible();
});

test("what can't be read is said, with a way to choose again", async ({ page }) => {
  await mockLibrary(page);
  await mockImports(page, {
    status: 422,
    error: "unreadable",
    message: "This Zotero RDF file couldn't be read: it isn't valid XML.",
  });
  await page.goto("/library/import");

  await fileInput(page).setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("x"),
  });
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Choose a BibTeX (.bib), RIS (.ris) or Zotero RDF (.rdf) file.",
  );

  await fileInput(page).setInputFiles({
    name: "broken.rdf",
    mimeType: "application/rdf+xml",
    buffer: Buffer.from("<rdf"),
  });
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "This Zotero RDF file couldn't be read: it isn't valid XML.",
  );
  await expect(page.getByRole("button", { name: "Choose folder…" })).toBeVisible();

  const empty = mkdtempSync(join(tmpdir(), "ic-import-"));
  mkdirSync(join(empty, "Papers"));
  writeFileSync(join(empty, "Papers", "a.pdf"), "%PDF-1.4");
  await folderInput(page).setInputFiles(join(empty, "Papers"));
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "There’s no BibTeX, RIS or Zotero RDF file in “Papers”.",
  );
});

test("a folder with two exports asks which one", async ({ page }) => {
  await mockLibrary(page);
  const imports = await mockImports(page);
  await page.goto("/library/import");

  await folderInput(page).setInputFiles(
    zoteroFolder({ "My Library/My Library.ris": "TY  - JOUR\nER  -\n" }).folder,
  );

  await expect(page.getByText("This folder has 2 exports. Which one?")).toBeVisible();
  await page.getByRole("button", { name: /My Library\/My Library\.ris/ }).click();
  await expect(page.getByRole("heading", { name: "6 entries in My Library.bib" })).toBeVisible();
  expect(imports.exportNames).toEqual(["My Library.ris"]);
});

test("a refused PDF is looked for online; a lost connection carries on", async ({ page }) => {
  await mockLibrary(page);
  const imports = await mockImports(page, summary(), (path, attempt) =>
    path === ATTENTION_PDF ? "refuse" : attempt === 1 ? "drop" : null,
  );
  await page.goto("/library/import");
  await folderInput(page).setInputFiles(zoteroFolder().folder);

  await page.getByRole("button", { name: "Upload 2 PDFs and import" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "The upload stopped: the server couldn’t be reached.",
  );
  expect(imports.starts).toEqual([]);

  await page.getByRole("button", { name: "Carry on uploading and import" }).click();
  await expect(page).toHaveURL(/\/library$/);
  expect(imports.uploads).toEqual([RESNET_PDF]);
  expect(imports.starts).toHaveLength(1);
  await expect(
    page.getByText("1 PDF couldn’t be uploaded, so it’s looked for online."),
  ).toBeVisible();
});

test("cancelling a summary throws it away", async ({ page }) => {
  await mockLibrary(page);
  const imports = await mockImports(page);
  await page.goto("/library/import");
  await folderInput(page).setInputFiles(zoteroFolder().folder);

  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page).toHaveURL(/\/library$/);
  await expect.poll(() => imports.cancels).toBe(1);
  expect(imports.uploads).toEqual([]);
});

test("the library's Add paper dialog and empty library lead to the import", async ({ page }) => {
  await mockLibrary(page);
  await page.goto("/library");
  await page.getByRole("button", { name: "Add paper" }).click();
  await page.getByRole("link", { name: "Import from Zotero or Mendeley…" }).click();
  await expect(page).toHaveURL(/\/library\/import$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await mockLibrary(page, []);
  await page.goto("/library");
  await page.getByRole("link", { name: "Import your library" }).click();
  await expect(page).toHaveURL(/\/library\/import$/);
});
