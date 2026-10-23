"use client";

import { Highlighter } from "lucide-react";

import { HIGHLIGHT_COLORS } from "@/components/viewer/ViewerToolbar";
import type { StoredHighlight } from "@/lib/api";

function swatch(color: string): string {
  return HIGHLIGHT_COLORS.find((item) => item.id === color)?.swatch ?? HIGHLIGHT_COLORS[0].swatch;
}

/** In reading order: by page, then down the page, then across. */
export function inReadingOrder(highlights: StoredHighlight[]): StoredHighlight[] {
  const top = (mark: StoredHighlight) => Math.min(...mark.boxes.map((box) => box.top), 1);
  const left = (mark: StoredHighlight) => Math.min(...mark.boxes.map((box) => box.left), 1);
  return [...highlights].sort(
    (a, b) => a.page_number - b.page_number || top(a) - top(b) || left(a) - left(b),
  );
}

/**
 * A paper's highlights (specs/014-paper-library, User Story 5): the same
 * marks as in each of its projects, in reading order. Choosing one shows it
 * on its page. Highlights made before their text was kept are listed by page.
 */
export function PaperHighlights({
  highlights,
  onChoose,
}: {
  /** null until the viewer has loaded them. */
  highlights: StoredHighlight[] | null;
  onChoose: (id: string) => void;
}) {
  if (highlights === null) {
    return <p className="px-2 text-sm text-muted-foreground">Loading highlights…</p>;
  }
  if (highlights.length === 0) {
    return (
      <div className="max-w-xs px-2 py-2 text-sm leading-relaxed text-muted-foreground">
        <p className="text-foreground">No highlights yet.</p>
        <p className="mt-1.5">
          Choose the highlighter{" "}
          <Highlighter aria-label="(the marker)" className="inline h-3.5 w-3.5 align-[-2px]" /> in
          the paper&rsquo;s toolbar, then select a passage to mark it. They&rsquo;re the same here
          and in every project this paper is in.
        </p>
      </div>
    );
  }

  const ordered = inReadingOrder(highlights);
  return (
    <div>
      <p className="px-2 pb-2 text-xs text-muted-foreground">
        {ordered.length === 1 ? "1 highlight" : `${ordered.length} highlights`}, in reading order
      </p>
      <ol aria-label="Highlights" className="flex flex-col">
        {ordered.map((mark) => (
          <li key={mark.id}>
            <button
              type="button"
              onClick={() => onChoose(mark.id)}
              className="group flex w-full items-start gap-3 rounded-md px-2 py-2.5 text-left transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                aria-hidden
                className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: swatch(mark.color) }}
              />
              <span className="min-w-0 flex-1">
                {mark.text ? (
                  <>
                    <span className="line-clamp-3 font-serif text-[0.875rem] leading-snug text-foreground">
                      {mark.text}
                    </span>
                    <span className="mt-1 block text-[0.6875rem] tabular-nums text-muted-foreground">
                      Page {mark.page_number}
                    </span>
                  </>
                ) : (
                  // Made before a highlight kept its text.
                  <span className="text-sm text-foreground">
                    Highlight on page {mark.page_number}
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
