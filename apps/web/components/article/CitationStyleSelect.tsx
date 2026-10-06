"use client";

import { Quote } from "lucide-react";

import type { CitationStyle } from "@/lib/api";

const STYLES: { value: CitationStyle; label: string }[] = [
  { value: "numbered", label: "Numbered" },
  { value: "author_year", label: "Author-year" },
];

/** How the article's citations read (specs/011-author-year-citations,
 * FR-001). Changing it changes no text: the citations stay pointed at the
 * same papers and pages. */
export function CitationStyleSelect({
  value,
  onChange,
  disabled,
  pending,
}: {
  value: CitationStyle;
  onChange: (style: CitationStyle) => void;
  disabled?: boolean;
  pending?: boolean;
}) {
  return (
    <label
      title="Citation style"
      className={`inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2 py-1 text-xs font-medium text-foreground transition-colors hover:bg-accent ${
        disabled || pending ? "opacity-50" : ""
      }`}
    >
      <Quote aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
      <span className="sr-only">Citation style</span>
      <select
        aria-label="Citation style"
        aria-busy={pending || undefined}
        value={value}
        disabled={disabled || pending}
        onChange={(event) => onChange(event.target.value as CitationStyle)}
        className="cursor-pointer bg-transparent py-0.5 pr-1 text-xs font-medium text-foreground focus:outline-none disabled:cursor-not-allowed"
      >
        {STYLES.map((style) => (
          <option key={style.value} value={style.value}>
            {style.label}
          </option>
        ))}
      </select>
    </label>
  );
}
