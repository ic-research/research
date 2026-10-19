"use client";

import type { Editor } from "@tiptap/react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  BookMarked,
  ChevronDown,
  Code,
  Highlighter,
  ImagePlus,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  ListTodo,
  Quote,
  Redo2,
  Search,
  SquareCode,
  Strikethrough,
  Subscript,
  Superscript,
  Table,
  Underline,
  Undo2,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { Popover } from "@/components/ui/Popover";
import { getDocument } from "@/lib/api";

const FONTS = [
  { id: "sans", label: "Sans", css: "var(--font-inter), ui-sans-serif, system-ui, sans-serif" },
  { id: "serif", label: "Serif", css: "var(--font-source-serif), Georgia, serif" },
  { id: "mono", label: "Mono", css: "var(--font-jetbrains), ui-monospace, Menlo, monospace" },
] as const;

const SIZES = [
  { id: "sm", label: "S", css: "14px" },
  { id: "md", label: "M", css: "16px" },
  { id: "lg", label: "L", css: "18px" },
  { id: "xl", label: "XL", css: "22px" },
] as const;

const COLORS = [
  { id: "ink", label: "Ink", css: "rgb(var(--foreground))" },
  { id: "muted", label: "Muted", css: "rgb(var(--muted-foreground))" },
  { id: "teal", label: "Teal", css: "rgb(var(--primary))" },
  { id: "amber", label: "Amber", css: "rgb(var(--warning))" },
  { id: "red", label: "Red", css: "rgb(var(--destructive))" },
] as const;

const HIGHLIGHTS = [
  { id: "none", label: "No highlight", css: null },
  { id: "amber", label: "Amber highlight", css: "rgb(var(--warning) / 0.35)" },
  { id: "teal", label: "Teal highlight", css: "rgb(var(--primary) / 0.28)" },
] as const;

const TITLE_OPTIONS = [
  { id: "paragraph", label: "Body" },
  { id: "1", label: "Title" },
  { id: "2", label: "Heading" },
  { id: "3", label: "Subheading" },
] as const;

function currentTitle(editor: Editor): string {
  if (editor.isActive("heading", { level: 1 })) return "1";
  if (editor.isActive("heading", { level: 2 })) return "2";
  if (editor.isActive("heading", { level: 3 })) return "3";
  return "paragraph";
}

function currentFont(editor: Editor): string {
  const family = editor.getAttributes("textStyle").fontFamily as string | undefined;
  return FONTS.find((font) => font.css === family)?.id ?? "sans";
}

function currentSize(editor: Editor): string {
  const size = editor.getAttributes("textStyle").fontSize as string | undefined;
  return SIZES.find((item) => item.css === size)?.id ?? "md";
}

function currentColor(editor: Editor): string {
  const color = editor.getAttributes("textStyle").color as string | undefined;
  return COLORS.find((item) => item.css === color)?.id ?? "ink";
}

function currentHighlight(editor: Editor): string {
  if (!editor.isActive("highlight")) return "none";
  const color = editor.getAttributes("highlight").color as string | undefined;
  return HIGHLIGHTS.find((item) => item.css === color)?.id ?? "amber";
}

function findRange(editor: Editor, query: string, after: number): { from: number; to: number } | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return null;
  let match: { from: number; to: number } | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (match || !node.isText || !node.text) return;
    const hay = node.text.toLowerCase();
    let start = 0;
    if (pos < after && pos + node.text.length > after) start = after - pos;
    else if (pos + node.text.length <= after) return;
    const idx = hay.indexOf(needle, start);
    if (idx >= 0) {
      match = { from: pos + idx, to: pos + idx + needle.length };
      return false;
    }
  });
  if (match) return match;
  editor.state.doc.descendants((node, pos) => {
    if (match || !node.isText || !node.text) return;
    const idx = node.text.toLowerCase().indexOf(needle);
    if (idx >= 0) {
      match = { from: pos + idx, to: pos + idx + needle.length };
      return false;
    }
  });
  return match;
}

export interface CitableDocument {
  id: string;
  title: string;
}

/** The number a new citation to this paper + page should carry: the same
 * number as an existing citation to that exact source (one number per
 * source, FR-005), otherwise the next unused one. */
function citationNumberFor(editor: Editor, documentId: string, page: number): number {
  let highest = 0;
  let existing: number | null = null;
  editor.state.doc.descendants((node) => {
    if (node.type.name !== "citation") return;
    const number = Number(node.attrs.number);
    if (number > highest) highest = number;
    if (node.attrs.documentId === documentId && Number(node.attrs.page) === page) existing = number;
  });
  return existing ?? highest + 1;
}

export function ArticleToolbar({
  editor,
  onInsertImage,
  documents = [],
}: {
  editor: Editor;
  onInsertImage: () => void;
  /** Project papers the researcher can cite by hand (specs/007, FR-009). */
  documents?: CitableDocument[];
}) {
  const [, setTick] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkHref, setLinkHref] = useState("");
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [citeOpen, setCiteOpen] = useState(false);
  // Formatting used now and then lives in the More panel (Write layout).
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const refresh = () => setTick((value) => value + 1);
    editor.on("selectionUpdate", refresh);
    editor.on("transaction", refresh);
    return () => {
      editor.off("selectionUpdate", refresh);
      editor.off("transaction", refresh);
    };
  }, [editor]);

  const title = currentTitle(editor);
  const font = currentFont(editor);
  const size = currentSize(editor);
  const color = currentColor(editor);
  const highlight = currentHighlight(editor);
  const inTable = editor.isActive("table");

  function applyLink(event: FormEvent) {
    event.preventDefault();
    const href = linkHref.trim();
    if (!href) {
      editor.chain().focus().unsetLink().run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }
    setLinkOpen(false);
  }

  function findNext() {
    const { to } = editor.state.selection;
    const match = findRange(editor, findQuery, to);
    if (!match) return;
    editor.chain().focus().setTextSelection(match).scrollIntoView().run();
  }

  function replaceCurrent() {
    const { from, to, empty } = editor.state.selection;
    if (empty) {
      findNext();
      return;
    }
    editor.chain().focus().insertContentAt({ from, to }, replaceQuery).run();
    findNext();
  }

  const closeMore = () => setMoreOpen(false);

  return (
    <div className="shrink-0 border-b border-border print:hidden">
      <div role="toolbar" aria-label="Formatting" className="flex items-center gap-0.5 px-2 py-1.5">
        <ToolbarIconButton
          label="Undo"
          disabled={!editor.can().undo()}
          onClick={() => editor.chain().focus().undo().run()}
        >
          <Undo2 className="h-3.5 w-3.5" />
        </ToolbarIconButton>
        <ToolbarIconButton
          label="Redo"
          disabled={!editor.can().redo()}
          onClick={() => editor.chain().focus().redo().run()}
        >
          <Redo2 className="h-3.5 w-3.5" />
        </ToolbarIconButton>
        <Divider />
        <label className="sr-only" htmlFor="article-title-style">
          Title style
        </label>
        <select
          id="article-title-style"
          aria-label="Title style"
          value={title}
          onChange={(event) => {
            const value = event.target.value;
            if (value === "paragraph") {
              editor.chain().focus().setParagraph().run();
              return;
            }
            editor
              .chain()
              .focus()
              .toggleHeading({ level: Number(value) as 1 | 2 | 3 })
              .run();
          }}
          className="h-7 rounded-md bg-transparent px-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {TITLE_OPTIONS.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
        <Divider />
        <ToolbarIconButton
          label="Bold"
          active={editor.isActive("bold")}
          onClick={() => editor.chain().focus().toggleBold().run()}
        >
          <Bold className="h-3.5 w-3.5" />
        </ToolbarIconButton>
        <ToolbarIconButton
          label="Italic"
          active={editor.isActive("italic")}
          onClick={() => editor.chain().focus().toggleItalic().run()}
        >
          <Italic className="h-3.5 w-3.5" />
        </ToolbarIconButton>
        <ToolbarIconButton
          label="Underline"
          active={editor.isActive("underline")}
          onClick={() => editor.chain().focus().toggleUnderline().run()}
        >
          <Underline className="h-3.5 w-3.5" />
        </ToolbarIconButton>
        <Divider />
        <ToolbarIconButton
          label="Bullet list"
          active={editor.isActive("bulletList")}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
        >
          <List className="h-3.5 w-3.5" />
        </ToolbarIconButton>
        <ToolbarIconButton
          label="Numbered list"
          active={editor.isActive("orderedList")}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
        >
          <ListOrdered className="h-3.5 w-3.5" />
        </ToolbarIconButton>
        <ToolbarIconButton
          label="Quote"
          active={editor.isActive("blockquote")}
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
        >
          <Quote className="h-3.5 w-3.5" />
        </ToolbarIconButton>
        <Divider />
        <ToolbarIconButton
          label="Link"
          active={editor.isActive("link") || linkOpen}
          onClick={() => {
            setFindOpen(false);
            setCiteOpen(false);
            setLinkHref((editor.getAttributes("link").href as string | undefined) ?? "");
            setLinkOpen((open) => !open);
          }}
        >
          <LinkIcon className="h-3.5 w-3.5" />
        </ToolbarIconButton>
        <ToolbarIconButton
          label="Insert citation"
          active={citeOpen}
          onClick={() => {
            setLinkOpen(false);
            setFindOpen(false);
            setCiteOpen((open) => !open);
          }}
        >
          <BookMarked className="h-3.5 w-3.5" />
        </ToolbarIconButton>
        <span className="flex-1" />
        <button
          ref={moreRef}
          type="button"
          aria-label="More formatting"
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((open) => !open)}
          className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors ${
            moreOpen ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"
          }`}
        >
          More
          <ChevronDown className={`h-3 w-3 transition-transform ${moreOpen ? "rotate-180" : ""}`} aria-hidden />
        </button>
      </div>

      <Popover open={moreOpen} onClose={closeMore} anchorRef={moreRef} label="More formatting" width={264}>
        <MoreGroup label="Format">
          <ToolbarIconButton
            label="Strikethrough"
            active={editor.isActive("strike")}
            onClick={() => editor.chain().focus().toggleStrike().run()}
          >
            <Strikethrough className="h-3.5 w-3.5" />
          </ToolbarIconButton>
          <ToolbarIconButton
            label="Inline code"
            active={editor.isActive("code")}
            onClick={() => editor.chain().focus().toggleCode().run()}
          >
            <Code className="h-3.5 w-3.5" />
          </ToolbarIconButton>
          <ToolbarIconButton
            label="Superscript"
            active={editor.isActive("superscript")}
            onClick={() => editor.chain().focus().unsetSubscript().toggleSuperscript().run()}
          >
            <Superscript className="h-3.5 w-3.5" />
          </ToolbarIconButton>
          <ToolbarIconButton
            label="Subscript"
            active={editor.isActive("subscript")}
            onClick={() => editor.chain().focus().unsetSuperscript().toggleSubscript().run()}
          >
            <Subscript className="h-3.5 w-3.5" />
          </ToolbarIconButton>
          <ToolbarIconButton
            label="Checklist"
            active={editor.isActive("taskList")}
            onClick={() => editor.chain().focus().toggleTaskList().run()}
          >
            <ListTodo className="h-3.5 w-3.5" />
          </ToolbarIconButton>
          <ToolbarIconButton
            label="Code block"
            active={editor.isActive("codeBlock")}
            onClick={() => editor.chain().focus().toggleCodeBlock().run()}
          >
            <SquareCode className="h-3.5 w-3.5" />
          </ToolbarIconButton>
        </MoreGroup>
        <MoreGroup label="Align">
          <ToolbarIconButton
            label="Align left"
            active={editor.isActive({ textAlign: "left" })}
            onClick={() => editor.chain().focus().setTextAlign("left").run()}
          >
            <AlignLeft className="h-3.5 w-3.5" />
          </ToolbarIconButton>
          <ToolbarIconButton
            label="Align center"
            active={editor.isActive({ textAlign: "center" })}
            onClick={() => editor.chain().focus().setTextAlign("center").run()}
          >
            <AlignCenter className="h-3.5 w-3.5" />
          </ToolbarIconButton>
          <ToolbarIconButton
            label="Align right"
            active={editor.isActive({ textAlign: "right" })}
            onClick={() => editor.chain().focus().setTextAlign("right").run()}
          >
            <AlignRight className="h-3.5 w-3.5" />
          </ToolbarIconButton>
          <ToolbarIconButton
            label="Justify"
            active={editor.isActive({ textAlign: "justify" })}
            onClick={() => editor.chain().focus().setTextAlign("justify").run()}
          >
            <AlignJustify className="h-3.5 w-3.5" />
          </ToolbarIconButton>
        </MoreGroup>
        <MoreGroup label="Text">
          <label className="sr-only" htmlFor="article-font">
            Font
          </label>
          <select
            id="article-font"
            aria-label="Font"
            value={font}
            onChange={(event) => {
              const next = FONTS.find((item) => item.id === event.target.value);
              if (!next || next.id === "sans") {
                editor.chain().focus().unsetFontFamily().run();
                return;
              }
              editor.chain().focus().setFontFamily(next.css).run();
            }}
            className="h-7 rounded-md border border-input bg-transparent px-1.5 text-xs text-foreground focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {FONTS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor="article-size">
            Size
          </label>
          <select
            id="article-size"
            aria-label="Size"
            value={size}
            onChange={(event) => {
              const next = SIZES.find((item) => item.id === event.target.value);
              if (!next || next.id === "md") {
                editor.chain().focus().unsetFontSize().run();
                return;
              }
              editor.chain().focus().setFontSize(next.css).run();
            }}
            className="h-7 rounded-md border border-input bg-transparent px-1.5 text-xs text-foreground focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {SIZES.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
          <div className="basis-full" />
          <div role="radiogroup" aria-label="Color" className="flex items-center gap-0.5">
            {COLORS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-label={item.label}
                aria-checked={color === item.id}
                onClick={() => {
                  if (item.id === "ink") {
                    editor.chain().focus().unsetColor().run();
                    return;
                  }
                  editor.chain().focus().setColor(item.css).run();
                }}
                className={`flex h-7 w-7 items-center justify-center rounded-md ${
                  color === item.id ? "bg-accent" : "hover:bg-accent"
                }`}
              >
                <span className="h-3 w-3 rounded-sm border border-border" style={{ background: item.css }} />
              </button>
            ))}
          </div>
          <Divider />
          <div role="radiogroup" aria-label="Highlight" className="flex items-center gap-0.5">
            {HIGHLIGHTS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-label={item.label}
                aria-checked={highlight === item.id}
                onClick={() => {
                  if (!item.css) {
                    editor.chain().focus().unsetHighlight().run();
                    return;
                  }
                  editor.chain().focus().toggleHighlight({ color: item.css }).run();
                }}
                className={`flex h-7 w-7 items-center justify-center rounded-md ${
                  highlight === item.id ? "bg-accent" : "hover:bg-accent"
                }`}
              >
                {item.css ? (
                  <span className="h-3 w-3 rounded-sm border border-border" style={{ background: item.css }} />
                ) : (
                  <Highlighter className="h-3 w-3 text-muted-foreground" />
                )}
              </button>
            ))}
          </div>
        </MoreGroup>
        <MoreGroup label="Insert" last>
          <MoreAction
            label="Insert image"
            icon={<ImagePlus className="h-3.5 w-3.5" />}
            onClick={() => {
              closeMore();
              onInsertImage();
            }}
          />
          <MoreAction
            label="Insert table"
            icon={<Table className="h-3.5 w-3.5" />}
            disabled={inTable}
            onClick={() => {
              closeMore();
              editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
            }}
          />
          <MoreAction
            label="Find and replace"
            icon={<Search className="h-3.5 w-3.5" />}
            onClick={() => {
              closeMore();
              setLinkOpen(false);
              setCiteOpen(false);
              setFindOpen(true);
            }}
          />
        </MoreGroup>
      </Popover>

      {inTable && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-2 py-1.5">
          <span className="text-xs text-muted-foreground">Table</span>
          <ToolbarTextButton
            label="Add column"
            onClick={() => editor.chain().focus().addColumnAfter().run()}
          />
          <ToolbarTextButton
            label="Add row"
            onClick={() => editor.chain().focus().addRowAfter().run()}
          />
          <ToolbarTextButton
            label="Delete table"
            onClick={() => editor.chain().focus().deleteTable().run()}
          />
        </div>
      )}
      {linkOpen && (
        <form
          onSubmit={applyLink}
          className="flex items-center gap-1.5 border-t border-border px-2 py-1.5"
        >
          <label className="sr-only" htmlFor="article-link-href">
            Link URL
          </label>
          <input
            id="article-link-href"
            value={linkHref}
            onChange={(event) => setLinkHref(event.target.value)}
            placeholder="https://"
            className="h-7 min-w-0 flex-1 rounded-md border border-input bg-muted/40 px-2 text-xs text-foreground outline-none focus:ring-1 focus:ring-ring"
          />
          <button
            type="submit"
            className="h-7 rounded-md bg-primary/15 px-2 text-xs font-medium text-foreground hover:bg-primary/25"
          >
            Apply
          </button>
          <button
            type="button"
            onClick={() => {
              editor.chain().focus().unsetLink().run();
              setLinkOpen(false);
            }}
            className="h-7 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            Remove
          </button>
        </form>
      )}
      {citeOpen && (
        <CitationForm
          documents={documents}
          onInsert={(documentId, page) => {
            const number = citationNumberFor(editor, documentId, page);
            editor.chain().focus().insertCitation({ number, documentId, page }).run();
            setCiteOpen(false);
          }}
          onCancel={() => setCiteOpen(false)}
        />
      )}
      {findOpen && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-2 py-1.5">
          <label className="sr-only" htmlFor="article-find">
            Find
          </label>
          <input
            id="article-find"
            autoFocus
            value={findQuery}
            onChange={(event) => setFindQuery(event.target.value)}
            placeholder="Find"
            className="h-7 w-40 rounded-md border border-input bg-muted/40 px-2 text-xs text-foreground outline-none focus:ring-1 focus:ring-ring"
          />
          <label className="sr-only" htmlFor="article-replace">
            Replace
          </label>
          <input
            id="article-replace"
            value={replaceQuery}
            onChange={(event) => setReplaceQuery(event.target.value)}
            placeholder="Replace"
            className="h-7 w-40 rounded-md border border-input bg-muted/40 px-2 text-xs text-foreground outline-none focus:ring-1 focus:ring-ring"
          />
          <ToolbarTextButton label="Find next" onClick={findNext} />
          <ToolbarTextButton label="Replace" onClick={replaceCurrent} />
          <span className="flex-1" />
          <ToolbarTextButton label="Close" onClick={() => setFindOpen(false)} />
        </div>
      )}
    </div>
  );
}

/** One labelled row of controls in the More panel. */
function MoreGroup({ label, last = false, children }: { label: string; last?: boolean; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className={`px-1.5 py-1.5 ${last ? "" : "border-b border-border"}`}>
      <p aria-hidden className="mb-1 px-0.5 text-[11px] font-medium text-muted-foreground">
        {label}
      </p>
      <div className="flex flex-wrap items-center gap-0.5">{children}</div>
    </div>
  );
}

function MoreAction({
  label,
  icon,
  onClick,
  disabled = false,
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex w-full items-center gap-2.5 rounded-md px-1.5 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
    >
      <span className="text-muted-foreground">{icon}</span>
      {label}
    </button>
  );
}

function CitationForm({
  documents,
  onInsert,
  onCancel,
}: {
  documents: CitableDocument[];
  onInsert: (documentId: string, page: number) => void;
  onCancel: () => void;
}) {
  const [documentId, setDocumentId] = useState(documents[0]?.id ?? "");
  const [page, setPage] = useState("1");
  const [pageCount, setPageCount] = useState<{ documentId: string; count: number } | null>(null);

  useEffect(() => {
    if (!documentId) return;
    let cancelled = false;
    getDocument(documentId)
      .then((detail) => {
        if (!cancelled && detail.page_count > 0) setPageCount({ documentId, count: detail.page_count });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [documentId]);

  if (documents.length === 0) {
    return (
      <div className="flex items-center gap-1.5 border-t border-border px-2 py-1.5 text-xs text-muted-foreground">
        Add a paper to this project to cite it.
        <ToolbarTextButton label="Close" onClick={onCancel} />
      </div>
    );
  }

  const maxPage = pageCount?.documentId === documentId ? pageCount.count : undefined;
  const pageNumber = Number(page);
  const pageValid = Number.isInteger(pageNumber) && pageNumber >= 1 && (maxPage === undefined || pageNumber <= maxPage);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!documentId || !pageValid) return;
    onInsert(documentId, pageNumber);
  }

  return (
    <form
      onSubmit={submit}
      aria-label="Insert citation"
      className="flex flex-wrap items-center gap-1.5 border-t border-border px-2 py-1.5"
    >
      <label className="sr-only" htmlFor="article-cite-paper">
        Paper
      </label>
      <select
        id="article-cite-paper"
        value={documentId}
        onChange={(event) => {
          setDocumentId(event.target.value);
          setPage("1");
        }}
        className="h-7 min-w-[10rem] flex-1 truncate rounded-md border border-input bg-muted/40 px-1.5 text-xs text-foreground outline-none focus:ring-1 focus:ring-ring"
      >
        {documents.map((doc) => (
          <option key={doc.id} value={doc.id}>
            {doc.title}
          </option>
        ))}
      </select>
      <label htmlFor="article-cite-page" className="text-xs text-muted-foreground">
        Page
      </label>
      <input
        id="article-cite-page"
        type="number"
        inputMode="numeric"
        min={1}
        max={maxPage}
        value={page}
        onChange={(event) => setPage(event.target.value)}
        aria-invalid={!pageValid}
        className="h-7 w-16 rounded-md border border-input bg-muted/40 px-2 text-xs tabular-nums text-foreground outline-none focus:ring-1 focus:ring-ring aria-[invalid=true]:border-destructive"
      />
      {maxPage !== undefined && <span className="text-xs text-muted-foreground">of {maxPage}</span>}
      <button
        type="submit"
        disabled={!pageValid}
        className="h-7 rounded-md bg-primary/15 px-2 text-xs font-medium text-foreground hover:bg-primary/25 disabled:opacity-40"
      >
        Insert
      </button>
      <ToolbarTextButton label="Cancel" onClick={onCancel} />
    </form>
  );
}

function Divider() {
  return <span className="mx-0.5 h-4 w-px bg-border" />;
}

function ToolbarIconButton({
  label,
  onClick,
  children,
  active = false,
  disabled = false,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors disabled:opacity-40 ${
        active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

function ToolbarTextButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="h-7 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
    >
      {label}
    </button>
  );
}
