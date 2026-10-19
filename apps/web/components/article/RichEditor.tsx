"use client";

import { Color } from "@tiptap/extension-color";
import { FontFamily } from "@tiptap/extension-font-family";
import Highlight from "@tiptap/extension-highlight";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import Table from "@tiptap/extension-table";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import TableRow from "@tiptap/extension-table-row";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyle } from "@tiptap/extension-text-style";
import Underline from "@tiptap/extension-underline";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useEffect, useRef, useState, type ChangeEvent } from "react";

import { ArticleToolbar, type CitableDocument } from "@/components/article/ArticleToolbar";
import { Citation } from "@/components/article/citationNode";
import type { CitationStyle } from "@/lib/api";
import { groupCitations } from "@/lib/citationGroups";
import { FontSize } from "@/components/article/fontSize";
import { looksLikeHtml, normalizeEditorHtml, toEditorHtml } from "@/lib/articleHtml";

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

function readImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function acceptImage(file: File): string | null {
  const type = file.type === "image/jpg" ? "image/jpeg" : file.type;
  if (!ALLOWED_IMAGE_TYPES.has(type)) return "Use a PNG, JPEG, WebP, or GIF image.";
  if (file.size > MAX_IMAGE_BYTES) return "Images must be 4MB or smaller.";
  return null;
}

export interface CitationClickPayload {
  documentId: string;
  page: number;
}

export function RichEditor({
  content,
  editable,
  onChange,
  onReady,
  onCitationClick,
  citableDocuments,
  citationStyle = "numbered",
  citationNames,
  citationOrder,
}: {
  content: string;
  editable: boolean;
  onChange: (html: string) => void;
  onReady?: (editor: Editor | null) => void;
  onCitationClick?: (payload: CitationClickPayload) => void;
  citableDocuments?: CitableDocument[];
  /** How citations read (specs/011-author-year-citations); the saved HTML
   * is the same either way. */
  citationStyle?: CitationStyle;
  citationNames?: Record<string, string>;
  /** Paper ids in References order, which author-year groups follow
   * (specs/012-merged-citations). */
  citationOrder?: string[];
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<Editor | null>(null);
  const insertImageRef = useRef<(file: File) => Promise<void>>(async () => undefined);
  const [error, setError] = useState<string | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onCitationClickRef = useRef(onCitationClick);
  onCitationClickRef.current = onCitationClick;

  // A click on a citation marker opens its source at the cited page.
  function openCitation(event: MouseEvent): boolean {
    const citationEl = (event.target as HTMLElement | null)?.closest("span.citation");
    if (!citationEl) return false;
    const documentId = citationEl.getAttribute("data-doc");
    const page = Number(citationEl.getAttribute("data-page"));
    if (!documentId || !page) return false;
    onCitationClickRef.current?.({ documentId, page });
    return true;
  }

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
      Underline,
      TextStyle,
      Color,
      FontFamily,
      FontSize,
      Highlight.configure({ multicolor: true }),
      Superscript,
      Subscript,
      Citation,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Link.configure({
        openOnClick: false,
        autolink: true,
        HTMLAttributes: { class: "article-link" },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Table.configure({
        resizable: false,
        HTMLAttributes: { class: "article-table" },
      }),
      TableRow,
      TableHeader,
      TableCell,
      Image.configure({
        allowBase64: true,
        HTMLAttributes: { class: "article-image" },
      }),
      Placeholder.configure({
        placeholder: "Write freely — or draft from your project notes.",
      }),
    ],
    content: toEditorHtml(content),
    editable,
    editorProps: {
      attributes: {
        "aria-label": "article-editor",
        class: "article-prose min-h-full px-3 py-3 text-sm leading-relaxed text-foreground focus:outline-none",
      },
      handlePaste(_view, event) {
        const file = [...(event.clipboardData?.files ?? [])].find((item) => item.type.startsWith("image/"));
        if (!file) return false;
        event.preventDefault();
        void insertImageRef.current(file);
        return true;
      },
      handleDrop(_view, event) {
        const file = [...(event.dataTransfer?.files ?? [])].find((item) => item.type.startsWith("image/"));
        if (!file) return false;
        event.preventDefault();
        void insertImageRef.current(file);
        return true;
      },
      // ProseMirror counts a second click on the same spot within half a
      // second as a double-click (then triple), which never reaches
      // handleClick, so clicking a citation again soon after (say, right
      // after scrolling Paper peek away) did nothing. Every click opens it.
      handleClick: (_view, _pos, event) => openCitation(event),
      handleDoubleClick: (_view, _pos, event) => openCitation(event),
      handleTripleClick: (_view, _pos, event) => openCitation(event),
    },
    onUpdate: ({ editor: next }) => {
      onChangeRef.current(next.getHTML());
    },
  });

  editorRef.current = editor;
  insertImageRef.current = async (file: File) => {
    const message = acceptImage(file);
    if (message) {
      setError(message);
      return;
    }
    const current = editorRef.current;
    if (!current) return;
    setError(null);
    const src = await readImageFile(file);
    current.chain().focus().setImage({ src }).run();
  };

  useEffect(() => {
    onReadyRef.current?.(editor ?? null);
    return () => onReadyRef.current?.(null);
  }, [editor]);

  // The order arrives as a new array with every article response; its
  // content, not its identity, decides whether the groups need redoing.
  const orderKey = (citationOrder ?? []).join(",");
  useEffect(() => {
    if (!editor) return;
    const names = citationNames ?? {};
    const order = Object.fromEntries((orderKey ? orderKey.split(",") : []).map((id, rank) => [id, rank]));
    editor.commands.setCitationLabels(citationStyle, (markers) => groupCitations(markers, citationStyle, names, order));
  }, [editor, citationStyle, citationNames, orderKey]);

  useEffect(() => {
    // No update event: toggling editability changes no content, and TipTap's
    // default emit reports whatever the editor holds at that instant — right
    // after Generate that can still be the old empty draft, which autosave
    // then wrote over the freshly generated article.
    editor?.setEditable(editable, false);
  }, [editor, editable]);

  useEffect(() => {
    if (!editor) return;
    const next = toEditorHtml(content);
    const current = editor.getHTML();
    if (normalizeEditorHtml(current) === normalizeEditorHtml(next || "<p></p>")) return;
    const wasMarkdown = Boolean(content.trim()) && !looksLikeHtml(content);
    editor.commands.setContent(next || "", false);
    if (wasMarkdown) onChangeRef.current(editor.getHTML());
  }, [content, editor]);

  if (!editor) {
    return <p className="text-sm text-muted-foreground">Loading editor…</p>;
  }

  return (
    <div className="print-flow flex min-h-0 flex-1 flex-col">
      <ArticleToolbar
        editor={editor}
        onInsertImage={() => fileRef.current?.click()}
        documents={citableDocuments}
      />
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void insertImageRef.current(file);
        }}
      />
      {error && <p className="mb-2 shrink-0 text-xs text-destructive">{error}</p>}
      <div className="print-flow min-h-0 flex-1 overflow-y-auto rounded-md border border-input bg-muted/40">
        <EditorContent editor={editor} className="article-editor-shell h-full min-h-full" />
      </div>
    </div>
  );
}
