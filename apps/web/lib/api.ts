export const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

export type IngestionStatus = "processing" | "ready" | "failed";

/** A paper's author (specs/011-author-year-citations): a person by family
 * and given names, or an organization by `name`. */
export interface Author {
  family?: string | null;
  given?: string | null;
  name?: string | null;
}

export interface DocumentSummary {
  id: string;
  /** The projects it's in, oldest first; none for a library-only paper (spec 014). */
  project_ids: string[];
  title: string;
  ingestion_status: IngestionStatus;
  last_opened_at: string | null;
  /** null until known (never looked up or entered); [] when none are listed. */
  authors?: Author[] | null;
  year?: number | null;
  /** Only on an arXiv/DOI import's response, e.g. that a preprint was added
   * instead of the published version (specs/009-arxiv-doi-import). */
  import_note?: string | null;
}

export interface DocumentDetail {
  id: string;
  project_ids: string[];
  title: string;
  ingestion_status: IngestionStatus;
  page_count: number;
  normalized_content_url: string | null;
  ingestion_error: string | null;
  /** The library's details (spec 014): null means never looked up; [] or
   * "" means looked up, or cleared by hand, and there's none. */
  authors?: Author[] | null;
  year?: number | null;
  venue?: string | null;
  abstract?: string | null;
  doi?: string | null;
  arxiv_id?: string | null;
  created_at?: string | null;
  category_ids?: string[];
  /** A lookup of missing details is running: fetch again to see it. */
  lookup_pending?: boolean;
}

export interface DocumentStatus {
  ingestion_status: IngestionStatus;
  ingestion_error: string | null;
}

export interface NotReadyError {
  error: "not_ready";
  ingestion_status: IngestionStatus | null;
}

export interface UploadRejected {
  error: string;
  message: string;
  limit?: string | number;
  /** `already_in_project` or `already_in_library`: the paper that's already there. */
  document_id?: string;
  title?: string;
}

export class UploadError extends Error {
  constructor(
    public body: UploadRejected,
    /** The project the upload was sent to. */
    public projectId?: string,
  ) {
    super(body.message);
  }
}

export interface ProjectSummary {
  id: string;
  title: string;
  created_at: string;
  last_opened_at: string | null;
}

export interface ProjectDetail {
  id: string;
  title: string;
  created_at: string;
  last_opened_at: string | null;
  documents: DocumentSummary[];
}

export async function createProject(title = "Untitled project"): Promise<ProjectSummary> {
  const response = await fetch(`${API_BASE_URL}/api/projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  if (!response.ok) throw new Error("Could not create a project.");
  return response.json();
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const response = await fetch(`${API_BASE_URL}/api/projects`);
  if (!response.ok) throw new Error("Failed to load your projects.");
  return response.json();
}

export async function getProject(id: string): Promise<ProjectDetail> {
  const response = await fetch(`${API_BASE_URL}/api/projects/${id}`);
  if (!response.ok) throw new Error("Failed to load this project.");
  return response.json();
}

export async function renameProject(id: string, title: string): Promise<ProjectSummary> {
  const response = await fetch(`${API_BASE_URL}/api/projects/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.message ?? "Could not rename this project.");
  }
  return response.json();
}

export async function deleteProject(id: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/projects/${id}`, { method: "DELETE" });
  if (!response.ok && response.status !== 204) {
    throw new Error("Could not delete this project.");
  }
}

export async function uploadDocument(
  input: { file: File } | { url: string },
  projectId?: string,
): Promise<{ project: ProjectSummary; document: DocumentSummary }> {
  let project: ProjectSummary;
  // From Home there's no project yet: one is created first and, if the
  // upload then fails, deleted again so no empty "Untitled project" is left
  // behind (specs/009-arxiv-doi-import, T014).
  const createdHere = !projectId;
  if (projectId) {
    project = { id: projectId, title: "", created_at: "", last_opened_at: null };
  } else {
    const guessed =
      "file" in input ? input.file.name.replace(/\.[^.]+$/, "") : "Untitled project";
    project = await createProject(guessed || "Untitled project");
  }

  const formData = new FormData();
  if ("file" in input) formData.append("file", input.file);
  else formData.append("url", input.url);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/projects/${project.id}/documents`, {
      method: "POST",
      body: formData,
    });
  } catch (err) {
    if (createdHere) await discardProject(project.id);
    throw err;
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as UploadRejected | null;
    if (createdHere) await discardProject(project.id);
    throw new UploadError(
      body ?? { error: "upload_failed", message: "Could not add this paper. Please try again." },
      createdHere ? undefined : project.id,
    );
  }

  const document = (await response.json()) as DocumentSummary;
  if (!projectId && document.title && project.title === "Untitled project") {
    try {
      project = await renameProject(project.id, document.title);
    } catch {
      /* keep the untitled name if rename fails */
    }
  }
  return { project, document };
}

/** Best-effort removal of a project this client just created for an upload
 * that then failed. A failure here leaves the empty project, which the
 * researcher can still delete by hand. */
async function discardProject(id: string): Promise<void> {
  try {
    await deleteProject(id);
  } catch {
    /* keep going: the upload's own error is what the researcher needs */
  }
}

export async function listDocuments(): Promise<DocumentSummary[]> {
  const projects = await listProjects();
  const nested = await Promise.all(
    projects.map(async (project) => {
      const response = await fetch(`${API_BASE_URL}/api/projects/${project.id}/documents`);
      if (!response.ok) return [];
      return response.json() as Promise<DocumentSummary[]>;
    }),
  );
  return nested.flat();
}

export class DocumentDetailsError extends Error {
  constructor(
    message: string,
    readonly error: string | null,
  ) {
    super(message);
  }
}

/** Edit a paper's details; only the fields given change
 * (specs/011-author-year-citations, FR-008; specs/014-paper-library, FR-012).
 * "" or null clears venue, abstract, DOI and arXiv ID. */
export async function updateDocumentDetails(
  id: string,
  details: {
    title?: string;
    authors?: Author[];
    year?: number | null;
    venue?: string | null;
    abstract?: string | null;
    doi?: string | null;
    arxiv_id?: string | null;
  },
): Promise<DocumentSummary> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(details),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new DocumentDetailsError(
      body?.message ?? "Could not save this paper's details.",
      body?.error ?? null,
    );
  }
  return response.json();
}

/** One row of the library (specs/014-paper-library, GET /api/library). */
export interface LibraryPaper {
  id: string;
  title: string;
  /** null until known; [] when none are listed. */
  authors: Author[] | null;
  year: number | null;
  venue: string | null;
  ingestion_status: IngestionStatus;
  ingestion_error: string | null;
  page_count: number;
  created_at: string;
  last_opened_at: string | null;
  project_ids: string[];
  category_ids: string[];
}

export interface LibraryCategory {
  id: string;
  name: string;
  /** null for a top-level category. */
  parent_id: string | null;
  /** Its papers, its subcategories' included, each once. */
  paper_count: number;
}

export interface LibraryRead {
  papers: LibraryPaper[];
  /** Parents first, each followed by its subcategories, by name. */
  categories: LibraryCategory[];
  /** Papers in no category. */
  unfiled: number;
}

export async function getLibrary(): Promise<LibraryRead> {
  const response = await fetch(`${API_BASE_URL}/api/library`);
  if (!response.ok) throw new Error("Could not load your library.");
  return response.json();
}

/** A paper straight into the library, in no project. A paper already there
 * is refused with `already_in_library` and its `document_id`. */
export async function addLibraryPaper(input: { file: File } | { url: string }): Promise<DocumentSummary> {
  const formData = new FormData();
  if ("file" in input) formData.append("file", input.file);
  else formData.append("url", input.url);
  const response = await fetch(`${API_BASE_URL}/api/library/papers`, { method: "POST", body: formData });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as UploadRejected | null;
    throw new UploadError(
      body ?? { error: "upload_failed", message: "Could not add this paper. Please try again." },
    );
  }
  return response.json();
}

/** A refused category change: `name_taken`, `invalid_name`, `invalid_parent`,
 * `unknown_category` or `unknown_paper`, with a message to show. */
export class CategoryError extends Error {
  constructor(
    message: string,
    readonly error: string | null,
  ) {
    super(message);
  }
}

async function categoryRequest<T>(path: string, init: RequestInit, fallback: string): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: init.body ? { "Content-Type": "application/json" } : undefined,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new CategoryError(body?.message ?? fallback, body?.error ?? null);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export function createCategory(name: string, parentId: string | null = null): Promise<LibraryCategory> {
  return categoryRequest(
    "/api/categories",
    { method: "POST", body: JSON.stringify({ name, parent_id: parentId }) },
    "Could not create this category.",
  );
}

export function renameCategory(id: string, name: string): Promise<LibraryCategory> {
  return categoryRequest(
    `/api/categories/${id}`,
    { method: "PATCH", body: JSON.stringify({ name }) },
    "Could not rename this category.",
  );
}

/** Its subcategories go too; its papers stay in the library. */
export function deleteCategory(id: string): Promise<void> {
  return categoryRequest(`/api/categories/${id}`, { method: "DELETE" }, "Could not delete this category.");
}

/** Sets all of a paper's categories. */
export function setPaperCategories(
  documentId: string,
  categoryIds: string[],
): Promise<{ category_ids: string[] }> {
  return categoryRequest(
    `/api/documents/${documentId}/categories`,
    { method: "PUT", body: JSON.stringify({ category_ids: categoryIds }) },
    "Could not change this paper's categories.",
  );
}

/** Adds papers to a category (dropped or chosen); ones already there stay. */
export function addPapersToCategory(categoryId: string, documentIds: string[]): Promise<LibraryCategory> {
  return categoryRequest(
    `/api/categories/${categoryId}/papers`,
    { method: "POST", body: JSON.stringify({ document_ids: documentIds }) },
    "Could not add these papers to the category.",
  );
}

/** Process a failed paper again from its stored file. */
export async function retryDocument(id: string): Promise<DocumentSummary> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${id}/retry`, { method: "POST" });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.message ?? "Could not process this paper again.");
  }
  return response.json();
}

/** Library papers into a project, as they are: nothing is processed again
 * (specs/014-paper-library, T008). */
export async function addPapersToProject(
  projectId: string,
  documentIds: string[],
): Promise<DocumentSummary[]> {
  const response = await fetch(`${API_BASE_URL}/api/projects/${projectId}/papers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ document_ids: documentIds }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.message ?? "Could not add this paper to the project.");
  }
  return response.json();
}

/** Take a paper out of a project only: it stays in the library and in any
 * other project (specs/014-paper-library, FR-004). */
export async function removeFromProject(projectId: string, documentId: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/projects/${projectId}/papers/${documentId}`, {
    method: "DELETE",
  });
  if (!response.ok && response.status !== 204) {
    throw new Error("Could not remove this paper from the project.");
  }
}

/* --- Importing from Zotero and Mendeley (specs/015-reference-manager-import) --- */

export type ImportPlan = "export_pdf" | "find_online" | "matches_library" | "matches_entry" | "cannot_import";
export type ImportOutcome = "pending" | "imported" | "matched" | "not_imported" | "not_started";
export type ImportStatus = "summarised" | "running" | "finished" | "cancelled";

/** A PDF beside the export, as the browser listed it: its path inside the
 * chosen folder, its size, and its SHA-256 ("" when it's too large to add). */
export interface ImportFileListed {
  path: string;
  size: number;
  sha256: string;
}

export interface ImportCategory {
  name: string;
  /** null for a top-level category. */
  parent: string | null;
  /** false: the import will make it. */
  exists: boolean;
  papers: number;
}

export interface ImportEntry {
  id: string;
  position: number;
  title: string | null;
  plan: ImportPlan;
  plan_reason: string | null;
  outcome: ImportOutcome;
  outcome_reason: string | null;
  document_id: string | null;
  doi: string | null;
  arxiv_id: string | null;
}

export interface ImportCounts {
  entries: number;
  export_pdf: number;
  find_online: number;
  matches_library: number;
  matches_entry: number;
  cannot_import: number;
}

export interface ImportProgress {
  pending: number;
  imported: number;
  matched: number;
  not_imported: number;
  not_started: number;
}

/** What an import will do, before anything is added (FR-002). */
export interface ImportSummary {
  id: string;
  source_name: string;
  format: "bibtex" | "ris" | "zotero_rdf";
  status: ImportStatus;
  counts: ImportCounts;
  /** New papers that will be processed, each embedded with the configured model. */
  to_process: number;
  categories: ImportCategory[];
  /** Collections deeper than two levels, and the category they fold into. */
  folded: { path: string[]; into: string[] }[];
  has_folders: boolean;
  /** Importable entries in no collection: these take the chosen category. */
  unfiled_entries: number;
  cannot_import: ImportEntry[];
  /** The listed paths to upload, one per entry added from the export's PDF. */
  needed_files: string[];
}

/** Where entries in no collection go: an existing category, a new one, or unfiled. */
export type UnfiledTarget = { category_id: string } | { new_category: string } | null;

export interface ImportDetail extends ImportSummary {
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  unfiled_target: UnfiledTarget;
  progress: ImportProgress;
  entries: ImportEntry[];
}

/** A refused import request, with the message to show. */
export class ImportError extends Error {
  constructor(
    message: string,
    public code: string,
    /** No answer at all: the network, not the import. */
    public offline = false,
  ) {
    super(message);
  }
}

async function importRequest<T>(path: string, init: RequestInit, fallback: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, init);
  } catch {
    throw new ImportError("Couldn’t reach the server. Check it’s running, then try again.", "offline", true);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ImportError(
      body?.message ?? fallback,
      body?.error ?? (response.status === 404 ? "not_found" : "failed"),
    );
  }
  return response.json();
}

/** Reads the export and plans each entry. Nothing is added yet. */
export function summariseImport(exportFile: File, manifest: ImportFileListed[]): Promise<ImportSummary> {
  const formData = new FormData();
  formData.append("export", exportFile, exportFile.name);
  formData.append("manifest", JSON.stringify(manifest));
  return importRequest("/api/imports", { method: "POST", body: formData }, "Couldn't read this export.");
}

/** One of `needed_files`. Answers how many are still to come. */
export function uploadImportFile(
  importId: string,
  path: string,
  file: File,
  signal?: AbortSignal,
): Promise<{ path: string; remaining: number }> {
  const formData = new FormData();
  formData.append("path", path);
  formData.append("file", file, file.name);
  return importRequest(
    `/api/imports/${importId}/files`,
    { method: "PUT", body: formData, signal },
    "Couldn't upload this PDF.",
  );
}

export function startImport(importId: string, unfiledTarget: UnfiledTarget): Promise<ImportDetail> {
  return importRequest(
    `/api/imports/${importId}/start`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ unfiled_target: unfiledTarget }),
    },
    "Couldn't start the import.",
  );
}

/** One past or running import, with its entries counted by outcome. */
export interface ImportListItem {
  id: string;
  source_name: string;
  format: ImportSummary["format"];
  status: ImportStatus;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  entries: number;
  progress: ImportProgress;
}

/** Every import, newest first. */
export function listImports(): Promise<ImportListItem[]> {
  return importRequest("/api/imports", {}, "Couldn’t load your imports.");
}

/** An import's report: every entry with what happened to it (FR-010). */
export function getImport(importId: string): Promise<ImportDetail> {
  return importRequest(`/api/imports/${importId}`, {}, "Couldn’t load this import.");
}

export function cancelImport(importId: string): Promise<ImportDetail> {
  return importRequest(`/api/imports/${importId}/cancel`, { method: "POST" }, "Couldn't cancel the import.");
}

export async function deleteDocument(id: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${id}`, { method: "DELETE" });
  if (!response.ok && response.status !== 204) {
    throw new Error("Could not delete this paper.");
  }
}

export interface DeskProject {
  id: string;
  title: string;
  paper_count: number;
  ready_count: number;
  last_opened_at: string | null;
  created_at: string;
  has_notes: boolean;
  has_article: boolean;
}

export interface DeskRead {
  projects: number;
  papers: number;
  ready: number;
  notes_started: number;
  articles_drafted: number;
  items: DeskProject[];
}

// --- Cross-project search (specs/010-cross-project-search) ---------------

export type SearchResultKind = "project" | "paper" | "note" | "draft" | "passage";

export interface SearchResult {
  kind: SearchResultKind;
  snippet: string;
  /** [start, end) offsets into `snippet` to highlight (word matches only). */
  highlights: [number, number][];
  match_count: number | null;
  document_id: string | null;
  title: string | null;
  section: string | null;
  page: number | null;
  similarity: number | null;
}

export interface SearchGroup {
  /** null for the Library group: papers and passages, each paper once (spec 014). */
  project: { id: string; title: string } | null;
  results: SearchResult[];
  more_papers: number;
}

export interface SearchRead {
  query: string;
  groups: SearchGroup[];
  meaning: { ran: boolean; error: { code: string; message: string } | null };
}

/** Word matches always; passages close in meaning only when `meaning` is
 * set (each is a paid embedding call, so the search box asks on Enter). */
export async function search(query: string, meaning: boolean, signal?: AbortSignal): Promise<SearchRead> {
  const params = new URLSearchParams({ q: query, meaning: String(meaning) });
  const response = await fetch(`${API_BASE_URL}/api/search?${params}`, { signal });
  if (!response.ok) throw new Error("Search failed.");
  return response.json();
}

export async function getDesk(): Promise<DeskRead> {
  const response = await fetch(`${API_BASE_URL}/api/desk`);
  if (!response.ok) throw new Error("Failed to load the desk.");
  return response.json();
}

export async function getDocumentStatus(id: string): Promise<DocumentStatus> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${id}/status`);
  if (!response.ok) throw new Error("Failed to load document status.");
  return response.json();
}

export class DocumentLoadError extends Error {
  constructor(readonly status: number) {
    super("Failed to load this document.");
  }
}

export async function getDocument(id: string): Promise<DocumentDetail> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${id}`);
  if (!response.ok) throw new DocumentLoadError(response.status);
  return response.json();
}

export function getDocumentFileUrl(id: string): string {
  return `${API_BASE_URL}/api/documents/${id}/file`;
}

export interface StoredHighlightBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface StoredHighlight {
  id: string;
  page_number: number;
  boxes: StoredHighlightBox[];
  color: string;
  thickness: number;
  /** The text it marks (spec 014, T013); null for highlights made before. */
  text?: string | null;
}

/** A paper's own notes (specs/014-paper-library, T009): the same in every
 * project. `updated_at` is null until something is written. */
export interface PaperNote {
  content: string;
  updated_at: string | null;
}

export async function getPaperNote(documentId: string): Promise<PaperNote> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${documentId}/note`);
  if (!response.ok) throw new Error("Could not load this paper's notes.");
  return response.json();
}

export async function putPaperNote(documentId: string, content: string): Promise<PaperNote> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${documentId}/note`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content }),
  });
  if (!response.ok) throw new Error("Could not save these notes.");
  return response.json();
}

export async function getDocumentHighlights(documentId: string): Promise<StoredHighlight[]> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${documentId}/highlights`);
  // Throw rather than return []: an empty list means "this paper has no
  // highlights", and the viewer would then save new marks over saved ones
  // it never received.
  if (!response.ok) throw new Error("Could not load this paper's highlights.");
  const body = (await response.json()) as { highlights?: StoredHighlight[] };
  return body.highlights ?? [];
}

export async function putDocumentHighlights(
  documentId: string,
  highlights: StoredHighlight[],
): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${documentId}/highlights`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ highlights }),
  });
  if (!response.ok) throw new Error("Could not save highlights.");
}

export type ChatTurnStatus = "pending" | "complete" | "failed";

export interface ChatTurnRead {
  id: string;
  question: string;
  selected_text: string | null;
  answer: string | null;
  status: ChatTurnStatus;
  cited_chunk_ids: string[];
  created_at: string;
  image_urls: string[];
}

export async function getChatHistory(projectId: string): Promise<ChatTurnRead[]> {
  const response = await fetch(`${API_BASE_URL}/api/projects/${projectId}/chat`);
  if (!response.ok) throw new Error("Failed to load chat history.");
  return response.json();
}

interface ChatStreamHandlers {
  onComplete: (data: { chat_turn_id: string; answer: string; cited_chunk_ids: string[] }) => void;
  onError: (data: { chat_turn_id: string; message: string }) => void;
}

/**
 * Consumes the POST /api/projects/{id}/chat SSE stream.
 * EventSource can't send a POST body, so this parses `event:`/`data:` frames
 * off a streamed fetch response by hand.
 */
export async function streamChat(
  projectId: string,
  body: {
    question: string;
    selected_text: string | null;
    focused_document_id?: string | null;
    images?: { image_base64: string; image_media_type: string }[];
  },
  handlers: ChatStreamHandlers,
): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/projects/${projectId}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (response.status === 409) {
    handlers.onError({ chat_turn_id: "", message: "This document isn't ready yet." });
    return;
  }
  if (response.status === 422) {
    const payload = await response.json().catch(() => null);
    handlers.onError({
      chat_turn_id: "",
      message: payload?.message ?? "That message could not be sent.",
    });
    return;
  }
  if (!response.ok || !response.body) {
    handlers.onError({ chat_turn_id: "", message: "Failed to reach the explainer." });
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let frameEnd = buffer.indexOf("\n\n");
    while (frameEnd !== -1) {
      const frame = buffer.slice(0, frameEnd);
      buffer = buffer.slice(frameEnd + 2);
      dispatchFrame(frame, handlers);
      frameEnd = buffer.indexOf("\n\n");
    }
  }
}

function dispatchFrame(frame: string, handlers: ChatStreamHandlers): void {
  const eventLine = frame.split("\n").find((line) => line.startsWith("event: "));
  const dataLine = frame.split("\n").find((line) => line.startsWith("data: "));
  if (!eventLine || !dataLine) return;

  const event = eventLine.slice("event: ".length);
  const data = JSON.parse(dataLine.slice("data: ".length));

  if (event === "complete") handlers.onComplete(data);
  else if (event === "error") handlers.onError(data);
}

export interface NoteProposalRead {
  selected_passage: string;
  suggestion: string;
}

export interface NoteRead {
  note_id: string;
  content: string;
  updated_at: string;
  pending_proposal: NoteProposalRead | null;
}

export async function getNote(projectId: string): Promise<NoteRead> {
  const response = await fetch(`${API_BASE_URL}/api/projects/${projectId}/note`);
  if (!response.ok) throw new Error("Failed to load your notes.");
  return response.json();
}

export async function patchNote(noteId: string, content: string): Promise<NoteRead> {
  const response = await fetch(`${API_BASE_URL}/api/notes/${noteId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content }),
  });
  if (!response.ok) throw new Error("save_failed");
  return response.json();
}

export async function quoteIntoNotes(
  projectId: string,
  body: { quoted_text: string; document_id: string; page: number },
): Promise<NoteRead> {
  const response = await fetch(`${API_BASE_URL}/api/projects/${projectId}/notes/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error("Could not add this passage to your notes.");
  return response.json();
}

export class ExtendError extends Error {}

export async function extendNote(
  noteId: string,
  body: { selected_passage: string; selection_start: number; selection_end: number },
): Promise<NoteProposalRead> {
  const response = await fetch(`${API_BASE_URL}/api/notes/${noteId}/extend`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);
    throw new ExtendError(errorBody?.message ?? "The extender failed to respond.");
  }
  return response.json();
}

export async function acceptProposal(noteId: string): Promise<NoteRead> {
  const response = await fetch(`${API_BASE_URL}/api/notes/${noteId}/proposal/accept`, {
    method: "POST",
  });
  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);
    throw new ExtendError(errorBody?.detail ?? "Could not accept the suggestion.");
  }
  return response.json();
}

export async function discardProposal(noteId: string): Promise<void> {
  await fetch(`${API_BASE_URL}/api/notes/${noteId}/proposal/discard`, { method: "POST" });
}

export interface EvaluationRead {
  coverage_gaps: string[];
  unsupported_claims: string[];
  uncited_claims: string[];
  overall_assessment: string;
  stale: boolean;
}

export interface CitationReference {
  number: number;
  document_id: string;
  page: number;
  snippet: string;
  source_excerpt_id: string | null;
}

export type CitationStyle = "numbered" | "author_year";

/** One line of the References list, formatted by the API for the article's
 * style (specs/011-author-year-citations). */
export interface ReferenceEntry {
  key: string;
  /** "[1]" in numbered style. */
  label: string | null;
  text: string;
  link: { label: string; url: string } | null;
  /** The cited page, in numbered style. */
  page: number | null;
  document_id: string;
  missing_details: boolean;
  removed: boolean;
}

export interface CitationDisplay {
  /** Each project paper's in-text name, "Vaswani et al., 2017"; a cited
   * paper missing from here has been removed from the project. */
  names: Record<string, string>;
  entries: ReferenceEntry[];
  /** Some papers' authors are being looked up in the background: fetch the
   * article again shortly to show them. */
  lookup_pending?: boolean;
}

export interface ArticleRead {
  id: string;
  title: string;
  content: string;
  updated_at: string;
  references: CitationReference[];
  citation_style: CitationStyle;
  citation_display: CitationDisplay;
  evaluation: EvaluationRead | null;
  pending_proposal: NoteProposalRead | null;
}

export class ArticleActionError extends Error {}

async function parseArticleError(response: Response, fallback: string): Promise<never> {
  const body = await response.json().catch(() => null);
  throw new ArticleActionError(body?.detail ?? body?.message ?? fallback);
}

export async function getArticle(projectId: string): Promise<ArticleRead> {
  const response = await fetch(`${API_BASE_URL}/api/projects/${projectId}/article`);
  if (!response.ok) throw new Error("Failed to load the article.");
  return response.json();
}

export async function patchArticle(
  articleId: string,
  body: { title?: string; content?: string; citation_style?: CitationStyle },
): Promise<ArticleRead> {
  const response = await fetch(`${API_BASE_URL}/api/articles/${articleId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error("save_failed");
  return response.json();
}

export async function generateArticle(projectId: string): Promise<ArticleRead> {
  const response = await fetch(`${API_BASE_URL}/api/projects/${projectId}/article`, { method: "POST" });
  if (!response.ok) await parseArticleError(response, "Article generation failed.");
  return response.json();
}

export async function evaluateArticle(articleId: string): Promise<EvaluationRead> {
  const response = await fetch(`${API_BASE_URL}/api/articles/${articleId}/evaluate`, { method: "POST" });
  if (!response.ok) await parseArticleError(response, "Evaluation failed.");
  return response.json();
}

export async function extendArticle(
  articleId: string,
  body: { selected_passage: string; selection_start: number; selection_end: number },
): Promise<NoteProposalRead> {
  const response = await fetch(`${API_BASE_URL}/api/articles/${articleId}/extend`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) await parseArticleError(response, "The extender failed to respond.");
  return response.json();
}

export async function acceptArticleProposal(articleId: string): Promise<ArticleRead> {
  const response = await fetch(`${API_BASE_URL}/api/articles/${articleId}/proposal/accept`, {
    method: "POST",
  });
  if (!response.ok) await parseArticleError(response, "Could not accept the suggestion.");
  return response.json();
}

export async function discardArticleProposal(articleId: string): Promise<void> {
  await fetch(`${API_BASE_URL}/api/articles/${articleId}/proposal/discard`, { method: "POST" });
}

export type ExportFormat = "md" | "docx";

export async function exportArticle(articleId: string, format: ExportFormat): Promise<void> {
  const response = await fetch(
    `${API_BASE_URL}/api/articles/${articleId}/export?format=${format}`,
  );
  if (!response.ok) throw new Error("Export failed.");
  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const match = disposition.match(/filename="(.+?)"/);
  const filename = match?.[1] ?? `article.${format}`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export type ConfigSource = "user" | "env" | null;

export interface CatalogModel {
  id: string;
  label: string;
  /** Whether it reads images; null when unknown (specs/013, scenario 2.4). */
  images?: boolean | null;
}

export interface CatalogProvider {
  id: string;
  label: string;
  models: CatalogModel[];
  /** Models come live from the account (Bedrock), not from `models`. */
  live?: boolean;
}

/** The AI tasks that can each have their own model (specs/013, FR-004). */
export type TaskId = "chat" | "writing" | "evaluate" | "extend";
export const TASK_IDS: TaskId[] = ["chat", "writing", "evaluate", "extend"];

export interface TaskModelRead {
  provider: string;
  model: string;
  accepts_images: boolean | null;
  follows_default: boolean;
}

export interface TaskModelWrite {
  provider: string;
  model: string;
  accepts_images?: boolean | null;
}

export interface ProviderSettingsRead {
  chat_provider: string;
  chat_model_name: string;
  embedding_provider: string;
  embedding_model_name: string;
  openai_api_key_set: boolean;
  openai_api_key_masked: string | null;
  anthropic_api_key_set: boolean;
  anthropic_api_key_masked: string | null;
  openrouter_api_key_set: boolean;
  openrouter_api_key_masked: string | null;
  gemini_api_key_set: boolean;
  gemini_api_key_masked: string | null;
  sarvam_api_key_set: boolean;
  sarvam_api_key_masked: string | null;
  bedrock_api_key_set: boolean;
  bedrock_api_key_masked: string | null;
  bedrock_region: string | null;
  bedrock_regions: string[];
  /** Providers a model can be chosen from: a key set (Bedrock: key and region). */
  providers_ready: Record<string, boolean>;
  default_accepts_images: boolean | null;
  tasks: Record<TaskId, TaskModelRead>;
  has_user_overrides: boolean;
  sources: {
    chat_provider: ConfigSource;
    chat_model_name: ConfigSource;
    embedding_provider: ConfigSource;
    embedding_model_name: ConfigSource;
    openai_api_key: ConfigSource;
    anthropic_api_key: ConfigSource;
    openrouter_api_key: ConfigSource;
    gemini_api_key: ConfigSource;
    sarvam_api_key?: ConfigSource;
    bedrock_api_key?: ConfigSource;
    bedrock_region?: ConfigSource;
  };
  catalog: {
    chat: CatalogProvider[];
    embedding: CatalogProvider[];
  };
}

export interface ProviderSettingsWrite {
  chat_provider?: string | null;
  chat_model_name?: string | null;
  embedding_provider?: string | null;
  embedding_model_name?: string | null;
  openai_api_key?: string | null;
  anthropic_api_key?: string | null;
  openrouter_api_key?: string | null;
  gemini_api_key?: string | null;
  sarvam_api_key?: string | null;
  bedrock_api_key?: string | null;
  bedrock_region?: string | null;
  chat_model_accepts_images?: boolean | null;
  /** A task set to null follows the default again. */
  tasks?: Partial<Record<TaskId, TaskModelWrite | null>>;
}

export class ProviderSettingsError extends Error {
  /** The API's error code, e.g. `key_refused` or `provider_not_ready`. */
  code: string | null;

  constructor(message: string, code: string | null = null) {
    super(message);
    this.code = code;
  }
}

async function parseProviderSettingsError(response: Response, fallback: string): Promise<never> {
  const body = await response.json().catch(() => null);
  throw new ProviderSettingsError(body?.message ?? body?.detail ?? fallback, body?.error ?? null);
}

/** One of a region's Bedrock models, as the account lists it (specs/013, FR-002). */
export interface BedrockModel {
  /** What a task calls: a model ID or a cross-region inference profile ID. */
  id: string;
  name: string;
  /** Who makes it (Anthropic, Amazon, ...). */
  provider: string;
  accepts_images: boolean;
  legacy: boolean;
  /** null: the key couldn't check the account's access. */
  available: boolean | null;
  reason: string | null;
  model_id: string;
  /** Something to know before choosing it, e.g. a first-call subscription. */
  note: string | null;
}

export interface BedrockModelsRead {
  region: string;
  fetched_at: string;
  availability_checked: boolean;
  chat: BedrockModel[];
  embedding: BedrockModel[];
}

export async function getBedrockModels(refresh = false): Promise<BedrockModelsRead> {
  const response = await fetch(
    `${API_BASE_URL}/api/settings/providers/bedrock/models${refresh ? "?refresh=true" : ""}`,
  );
  if (!response.ok) await parseProviderSettingsError(response, "Could not list Bedrock models.");
  return response.json();
}

export interface ProviderTestRead {
  ok: boolean;
  provider: string;
  model: string;
  latency_ms: number | null;
  message: string | null;
}

/** One tiny structured request on a task's model, or an unsaved choice (FR-008). */
export async function testProviderModel(body: {
  task?: TaskId | "default";
  provider?: string;
  model?: string;
}): Promise<ProviderTestRead> {
  const response = await fetch(`${API_BASE_URL}/api/settings/providers/test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) await parseProviderSettingsError(response, "Could not run the test.");
  return response.json();
}

export async function getProviderSettings(): Promise<ProviderSettingsRead> {
  const response = await fetch(`${API_BASE_URL}/api/settings/providers`);
  if (!response.ok) await parseProviderSettingsError(response, "Failed to load model settings.");
  return response.json();
}

export async function updateProviderSettings(
  body: ProviderSettingsWrite,
): Promise<ProviderSettingsRead> {
  const response = await fetch(`${API_BASE_URL}/api/settings/providers`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) await parseProviderSettingsError(response, "Could not save model settings.");
  return response.json();
}

export async function resetProviderSettings(): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/settings/providers`, { method: "DELETE" });
  if (!response.ok && response.status !== 204) {
    await parseProviderSettingsError(response, "Could not reset model settings.");
  }
}

/** One embedding model's index (specs/013-bedrock-models, User Story 4). */
export interface EmbeddingIndexRead {
  id: string;
  provider: string;
  model: string;
  status: "ready" | "building" | "failed" | "cancelled";
  active: boolean;
  documents_total: number;
  documents_done: number;
  error: string | null;
  /** Holds every ready paper: switching to it needs no re-indexing. */
  current: boolean;
  similarity_cutoff: number;
}

export interface EmbeddingSettingsRead {
  active: EmbeddingIndexRead;
  /** A build in progress, or the last one that stopped. */
  building: EmbeddingIndexRead | null;
  indexes: EmbeddingIndexRead[];
  papers: number;
  passages: number;
}

export async function getEmbeddingSettings(): Promise<EmbeddingSettingsRead> {
  const response = await fetch(`${API_BASE_URL}/api/settings/embeddings`);
  if (!response.ok) await parseProviderSettingsError(response, "Could not load the embedding model.");
  return response.json();
}

/** A switch either happened, is building, or needs confirming first. */
export type EmbeddingSwitchResult =
  | { kind: "switched" | "building"; state: EmbeddingSettingsRead }
  | { kind: "confirm"; message: string; papers: number; passages: number };

export async function switchEmbeddingModel(
  provider: string,
  model: string,
  confirm = false,
): Promise<EmbeddingSwitchResult> {
  const response = await fetch(`${API_BASE_URL}/api/settings/embeddings/switch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider, model, confirm }),
  });
  if (response.status === 409) {
    const body = await response.json().catch(() => null);
    if (body?.error === "confirm_reindex") {
      return { kind: "confirm", message: body.message, papers: body.papers, passages: body.passages };
    }
    throw new ProviderSettingsError(body?.message ?? "Could not change the embedding model.", body?.error ?? null);
  }
  if (!response.ok) await parseProviderSettingsError(response, "Could not change the embedding model.");
  return { kind: response.status === 202 ? "building" : "switched", state: await response.json() };
}

export async function resumeEmbeddingBuild(indexId: string): Promise<EmbeddingSettingsRead> {
  const response = await fetch(`${API_BASE_URL}/api/settings/embeddings/resume`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ index_id: indexId }),
  });
  if (!response.ok) await parseProviderSettingsError(response, "Could not resume the build.");
  return response.json();
}
