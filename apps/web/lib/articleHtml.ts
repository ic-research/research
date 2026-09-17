/** Convert stored article content (markdown or HTML) for the document editor. */

export function looksLikeHtml(content: string): boolean {
  return /<\/?(p|h[1-6]|div|img|ul|ol|blockquote|span)\b/i.test(content);
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function paragraphs(body: string): string {
  return body
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/** Existing markdown drafts and generate-from-notes output become editor HTML. */
export function toEditorHtml(content: string): string {
  const text = (content || "").trim();
  if (!text) return "";
  if (looksLikeHtml(text)) return content;

  const lines = text.split("\n");
  const html: string[] = [];
  let heading = "";
  let body: string[] = [];

  function flush() {
    const block = body.join("\n").trim();
    if (heading) html.push(`<h2>${escapeHtml(heading)}</h2>`);
    if (block) html.push(paragraphs(block));
    heading = "";
    body = [];
  }

  for (const line of lines) {
    if (line.startsWith("## ")) {
      flush();
      heading = line.slice(3).trim();
    } else if (line.startsWith("# ")) {
      flush();
      html.push(`<h1>${escapeHtml(line.slice(2).trim())}</h1>`);
    } else {
      body.push(line);
    }
  }
  flush();
  return html.join("");
}

export function normalizeEditorHtml(html: string): string {
  return html
    .replace(/<p>\s*<\/p>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function isBlankEditorContent(content: string): boolean {
  if (/<img\b/i.test(content)) return false;
  return !content.replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").trim();
}
