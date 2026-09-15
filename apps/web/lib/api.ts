export const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

export type IngestionStatus = "processing" | "ready" | "failed";

export interface DocumentSummary {
  id: string;
  title: string;
  ingestion_status: IngestionStatus;
  last_opened_at: string | null;
}

export interface DocumentDetail {
  id: string;
  title: string;
  ingestion_status: IngestionStatus;
  page_count: number;
  normalized_content_url: string | null;
  ingestion_error: string | null;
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
}

export class UploadError extends Error {
  constructor(public body: UploadRejected) {
    super(body.message);
  }
}

export async function uploadDocument(input: { file: File } | { url: string }): Promise<DocumentSummary> {
  const formData = new FormData();
  if ("file" in input) formData.append("file", input.file);
  else formData.append("url", input.url);

  const response = await fetch(`${API_BASE_URL}/api/documents`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as UploadRejected | null;
    throw new UploadError(
      body ?? { error: "upload_failed", message: "Could not add this paper. Please try again." },
    );
  }

  return response.json();
}

export async function listDocuments(): Promise<DocumentSummary[]> {
  const response = await fetch(`${API_BASE_URL}/api/documents`);
  if (!response.ok) throw new Error("Failed to load the document library.");
  return response.json();
}

export async function renameDocument(id: string, title: string): Promise<DocumentSummary> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.message ?? "Could not rename this paper.");
  }
  return response.json();
}

export async function deleteDocument(id: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${id}`, { method: "DELETE" });
  if (!response.ok && response.status !== 204) {
    throw new Error("Could not delete this paper.");
  }
}

export interface DeskDocument {
  id: string;
  title: string;
  ingestion_status: IngestionStatus;
  last_opened_at: string | null;
  created_at: string;
  has_notes: boolean;
  has_article: boolean;
}

export interface DeskRead {
  papers: number;
  ready: number;
  notes_started: number;
  articles_drafted: number;
  documents: DeskDocument[];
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

export async function getDocument(id: string): Promise<DocumentDetail> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${id}`);
  if (!response.ok) throw new Error("Failed to load this document.");
  return response.json();
}

export function getDocumentFileUrl(id: string): string {
  return `${API_BASE_URL}/api/documents/${id}/file`;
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

export async function getChatHistory(documentId: string): Promise<ChatTurnRead[]> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${documentId}/chat`);
  if (!response.ok) throw new Error("Failed to load chat history.");
  return response.json();
}

interface ChatStreamHandlers {
  onComplete: (data: { chat_turn_id: string; answer: string; cited_chunk_ids: string[] }) => void;
  onError: (data: { chat_turn_id: string; message: string }) => void;
}

/**
 * Consumes the POST /api/documents/{id}/chat SSE stream (contracts/api.md).
 * EventSource can't send a POST body, so this parses `event:`/`data:` frames
 * off a streamed fetch response by hand.
 */
export async function streamChat(
  documentId: string,
  body: {
    question: string;
    selected_text: string | null;
    images?: { image_base64: string; image_media_type: string }[];
  },
  handlers: ChatStreamHandlers,
): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${documentId}/chat`, {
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

export async function getNote(documentId: string): Promise<NoteRead> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${documentId}/note`);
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

export interface ArticleSection {
  heading: string;
  content: string;
}

export interface EvaluationRead {
  coverage_gaps: string[];
  unsupported_claims: string[];
  overall_assessment: string;
  stale: boolean;
}

export interface ArticleRead {
  id: string;
  title: string;
  sections: ArticleSection[];
  updated_at: string;
  evaluation: EvaluationRead | null;
}

export class ArticleActionError extends Error {}

async function parseArticleError(response: Response, fallback: string): Promise<never> {
  const body = await response.json().catch(() => null);
  throw new ArticleActionError(body?.message ?? fallback);
}

export async function getArticle(documentId: string): Promise<ArticleRead | null> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${documentId}/article`);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Failed to load the article.");
  return response.json();
}

export async function generateArticle(documentId: string): Promise<ArticleRead> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${documentId}/article`, { method: "POST" });
  if (!response.ok) await parseArticleError(response, "Article generation failed.");
  return response.json();
}

export async function evaluateArticle(articleId: string): Promise<EvaluationRead> {
  const response = await fetch(`${API_BASE_URL}/api/articles/${articleId}/evaluate`, { method: "POST" });
  if (!response.ok) await parseArticleError(response, "Evaluation failed.");
  return response.json();
}

export async function reviseSection(
  articleId: string,
  index: number,
  instruction: string | null,
): Promise<ArticleRead> {
  const response = await fetch(`${API_BASE_URL}/api/articles/${articleId}/sections/${index}/revise`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ instruction }),
  });
  if (!response.ok) await parseArticleError(response, "Section revision failed.");
  return response.json();
}

export type ConfigSource = "user" | "env" | null;

export interface CatalogModel {
  id: string;
  label: string;
}

export interface CatalogProvider {
  id: string;
  label: string;
  models: CatalogModel[];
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
}

export class ProviderSettingsError extends Error {}

async function parseProviderSettingsError(response: Response, fallback: string): Promise<never> {
  const body = await response.json().catch(() => null);
  throw new ProviderSettingsError(body?.message ?? body?.detail ?? fallback);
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
