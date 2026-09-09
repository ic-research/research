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
  limit: string | number;
}

export class UploadError extends Error {
  constructor(public body: UploadRejected) {
    super(body.message);
  }
}

export async function uploadDocument(file: File): Promise<DocumentSummary> {
  const formData = new FormData();
  formData.append("file", file);

  const response = await fetch(`${API_BASE_URL}/api/documents`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const body = (await response.json()) as UploadRejected;
    throw new UploadError(body);
  }

  return response.json();
}

export async function listDocuments(): Promise<DocumentSummary[]> {
  const response = await fetch(`${API_BASE_URL}/api/documents`);
  if (!response.ok) throw new Error("Failed to load the document library.");
  return response.json();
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

/** Result discriminates on `ready` so callers can render the "still processing"
 * placeholder (Edge Case) without a separate status round-trip. */
export type DocumentDetailResult =
  | { ready: true; document: DocumentDetail }
  | { ready: false; status: IngestionStatus };

export async function getDocument(id: string): Promise<DocumentDetailResult> {
  const response = await fetch(`${API_BASE_URL}/api/documents/${id}`);
  if (response.status === 409) {
    const body = (await response.json()) as NotReadyError;
    return { ready: false, status: body.ingestion_status ?? "processing" };
  }
  if (!response.ok) throw new Error("Failed to load this document.");
  const document = (await response.json()) as DocumentDetail;
  return { ready: true, document };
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
