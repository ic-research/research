/**
 * Normalize LLM math to the same delimiters Cursor/VS Code use with
 * remark-math: `$...$` inline (no newlines) and `$$...$$` display blocks.
 *
 * remark-math follows CommonMark code rules, so a `$` on its own line is
 * literal text, and GFM would steal `_` inside TeX unless math is parsed first.
 */
export function prepareChatMarkdown(markdown: string): string {
  let text = markdown.replace(/\r\n/g, "\n");

  // LaTeX display/inline fences models often emit instead of dollars.
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_match, body: string) => {
    return `\n\n$$\n${body.trim()}\n$$\n\n`;
  });
  text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_match, body: string) => `$${body.trim()}$`);

  // `$` alone on a line wrapping a block — invalid as inline math.
  text = text.replace(/(^|\n)\$[ \t]*\n([\s\S]*?)\n[ \t]*\$[ \t]*(?=\n|$)/g, (_match, lead: string, body: string) => {
    return `${lead}$$\n${body.trim()}\n$$`;
  });

  return text;
}
