"use client";

import { FileDown, FileText, MoreHorizontal, Printer } from "lucide-react";
import { useCallback, useRef, useState } from "react";

import { Popover } from "@/components/ui/Popover";
import type { CitationStyle, ExportFormat } from "@/lib/api";

const STYLES: { value: CitationStyle; label: string; sample: string }[] = [
  { value: "numbered", label: "Numbered", sample: "[1]" },
  { value: "author_year", label: "Author-year", sample: "(Name, 2017)" },
];

const EXPORTS: { format: ExportFormat | "pdf"; label: string; icon: typeof FileText }[] = [
  { format: "pdf", label: "PDF (Print)", icon: Printer },
  { format: "docx", label: "Word (.docx)", icon: FileText },
  { format: "md", label: "Markdown (.md)", icon: FileDown },
];

/**
 * The article's settings and exports, behind one ⋯ button in the studio
 * header: things changed once per article or once per draft, not while
 * writing. Citation style (specs/011) and Export (specs/008) used to sit
 * among the writing actions.
 */
export function ArticleMenu({
  citationStyle,
  onCitationStyle,
  styleDisabled,
  stylePending,
  canExport,
  onExport,
}: {
  citationStyle: CitationStyle;
  onCitationStyle: (style: CitationStyle) => void;
  /** An AI action is running: the style can't change meanwhile. */
  styleDisabled?: boolean;
  /** A style change is being saved (the server may look up authors). */
  stylePending?: boolean;
  canExport: boolean;
  onExport: (format: ExportFormat | "pdf") => void;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const styleLocked = styleDisabled || stylePending;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label="Article options"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground ${
          open ? "bg-accent text-foreground" : ""
        }`}
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      <Popover open={open} onClose={close} anchorRef={triggerRef} label="Article options" width={248}>
        <div className="px-2 pb-1.5 pt-1">
          <p id="article-citation-style" className="text-xs font-medium text-muted-foreground">
            Citation style
          </p>
          <div
            role="radiogroup"
            aria-labelledby="article-citation-style"
            aria-busy={stylePending || undefined}
            className="mt-1.5 grid grid-cols-2 gap-1 rounded-md bg-muted/60 p-0.5"
          >
            {STYLES.map((style) => {
              const selected = style.value === citationStyle;
              return (
                <button
                  key={style.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={styleLocked}
                  onClick={() => !selected && onCitationStyle(style.value)}
                  className={`flex flex-col items-start rounded-[5px] px-2 py-1.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                    selected ? "bg-card text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.25)]" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span className="text-xs font-medium">{style.label}</span>
                  <span className="text-[11px] tabular-nums opacity-70">{style.sample}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="my-1 h-px bg-border" />
        <p className="px-2 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">Export</p>
        {EXPORTS.map((item) => (
          <button
            key={item.format}
            type="button"
            disabled={!canExport}
            onClick={() => {
              close();
              onExport(item.format);
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
          >
            <item.icon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
            {item.label}
          </button>
        ))}
        {!canExport && <p className="px-2 pb-1 pt-0.5 text-xs text-muted-foreground">Write or generate a draft to export it.</p>}
      </Popover>
    </>
  );
}
