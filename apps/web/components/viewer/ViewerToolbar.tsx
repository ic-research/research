"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  CaseSensitive,
  ChevronLeft,
  ChevronRight,
  Crop,
  Download,
  Highlighter,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  Search,
  X,
} from "lucide-react";

export const HIGHLIGHT_COLORS = [
  { id: "teal", label: "Teal", swatch: "#3D8B82", css: "rgb(var(--primary) / 0.42)" },
  { id: "yellow", label: "Yellow", swatch: "#EAB308", css: "rgba(250, 204, 21, 0.5)" },
  { id: "cyan", label: "Cyan", swatch: "#22D3EE", css: "rgba(34, 211, 238, 0.42)" },
  { id: "green", label: "Green", swatch: "#4ADE80", css: "rgba(74, 222, 128, 0.45)" },
  { id: "magenta", label: "Magenta", swatch: "#F472B6", css: "rgba(244, 114, 182, 0.42)" },
  { id: "red", label: "Red", swatch: "#F87171", css: "rgba(248, 113, 113, 0.45)" },
] as const;

export type HighlightColorId = (typeof HIGHLIGHT_COLORS)[number]["id"];

const ICON =
  "flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40";

function Divider() {
  return <span className="mx-0.5 hidden h-4 w-px bg-border sm:block" />;
}

function ToolbarButton({
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <span className="group/tip relative inline-flex">
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        disabled={disabled}
        onClick={onClick}
        className={`${ICON} ${pressed ? "bg-primary/15 text-primary" : ""}`}
      >
        {children}
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute left-1/2 top-full z-50 mt-1.5 -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-popover px-2 py-1 text-[11px] text-popover-foreground opacity-0 shadow-sm transition-opacity group-hover/tip:opacity-100"
      >
        {label}
      </span>
    </span>
  );
}

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="flex justify-center">
      <div className="flex max-w-full flex-wrap items-center gap-2 rounded-md border border-border bg-card px-2.5 py-1.5">
        {children}
      </div>
    </div>
  );
}

export function ViewerToolbar({
  numPages,
  currentPage,
  pageDraft,
  onPageDraft,
  onCommitPage,
  onPrevPage,
  onNextPage,
  scale,
  minScale,
  maxScale,
  onZoomOut,
  onZoomIn,
  onReload,
  findOpen,
  findQuery,
  findIndex,
  findCount,
  findBusy = false,
  findCaseSensitive,
  onToggleFind,
  onFindQuery,
  onFindPrev,
  onFindNext,
  onFindCaseSensitive,
  onCloseFind,
  highlightMode,
  highlightColor,
  highlightThickness,
  showHighlights,
  onToggleHighlight,
  onHighlightColor,
  onHighlightThickness,
  onShowHighlights,
  captureMode,
  askEnabled,
  onToggleCapture,
  fullscreen,
  onToggleFullscreen,
  onDownloadOriginal,
  onDownloadHighlighted,
  hasHighlights,
  onPrint,
}: {
  numPages: number;
  currentPage: number;
  pageDraft: string;
  onPageDraft: (value: string) => void;
  onCommitPage: () => void;
  onPrevPage: () => void;
  onNextPage: () => void;
  scale: number;
  minScale: number;
  maxScale: number;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onReload: () => void;
  findOpen: boolean;
  findQuery: string;
  findIndex: number;
  findCount: number;
  findBusy?: boolean;
  findCaseSensitive: boolean;
  onToggleFind: () => void;
  onFindQuery: (value: string) => void;
  onFindPrev: () => void;
  onFindNext: () => void;
  onFindCaseSensitive: () => void;
  onCloseFind: () => void;
  highlightMode: boolean;
  highlightColor: HighlightColorId;
  highlightThickness: number;
  showHighlights: boolean;
  onToggleHighlight: () => void;
  onHighlightColor: (id: HighlightColorId) => void;
  onHighlightThickness: (value: number) => void;
  onShowHighlights: (value: boolean) => void;
  captureMode: boolean;
  askEnabled: boolean;
  onToggleCapture: () => void;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  onDownloadOriginal: () => void;
  onDownloadHighlighted: () => void;
  hasHighlights: boolean;
  onPrint: () => void;
}) {
  const [downloadOpen, setDownloadOpen] = useState(false);
  const downloadRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!downloadOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (downloadRef.current?.contains(event.target as Node)) return;
      setDownloadOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setDownloadOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [downloadOpen]);

  const findStatus = !findQuery.trim()
    ? ""
    : findBusy
      ? "Searching…"
      : findCount === 0
        ? "0 of 0"
        : `${findIndex + 1} of ${findCount}`;

  return (
    <div className="mb-2 shrink-0 space-y-2 overflow-visible">
      <div className="flex flex-wrap items-center justify-center gap-0.5 rounded-md border border-border bg-card/95 px-1.5 py-1">
        <ToolbarButton label="Search" pressed={findOpen} onClick={onToggleFind}>
          <Search className="h-3.5 w-3.5" />
        </ToolbarButton>
        <Divider />
        <ToolbarButton label="Previous page" disabled={currentPage <= 1} onClick={onPrevPage}>
          <ChevronLeft className="h-3.5 w-3.5" />
        </ToolbarButton>
        <label className="flex items-center gap-1 px-1 text-xs tabular-nums text-muted-foreground">
          <span className="sr-only">Current page</span>
          <input
            aria-label="Current page"
            inputMode="numeric"
            value={pageDraft}
            onChange={(event) => onPageDraft(event.target.value)}
            onBlur={onCommitPage}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                onCommitPage();
              }
            }}
            className="h-7 w-9 rounded-md border border-border bg-background text-center text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
          <span aria-label={`${currentPage} of ${numPages}`}>of {numPages || "—"}</span>
        </label>
        <ToolbarButton label="Next page" disabled={!numPages || currentPage >= numPages} onClick={onNextPage}>
          <ChevronRight className="h-3.5 w-3.5" />
        </ToolbarButton>
        <Divider />
        <ToolbarButton label="Zoom out" disabled={scale <= minScale} onClick={onZoomOut}>
          <Minus className="h-3.5 w-3.5" />
        </ToolbarButton>
        <span className="w-11 text-center text-xs tabular-nums text-muted-foreground">{Math.round(scale * 100)}%</span>
        <ToolbarButton label="Zoom in" disabled={scale >= maxScale} onClick={onZoomIn}>
          <Plus className="h-3.5 w-3.5" />
        </ToolbarButton>
        <ToolbarButton label="Reload" onClick={onReload}>
          <RefreshCw className="h-3.5 w-3.5" />
        </ToolbarButton>
        <Divider />
        <ToolbarButton label="Highlight" pressed={highlightMode} onClick={onToggleHighlight}>
          <Highlighter className="h-3.5 w-3.5" />
        </ToolbarButton>
        {askEnabled && (
          <ToolbarButton label="Capture region" pressed={captureMode} onClick={onToggleCapture}>
            <Crop className="h-3.5 w-3.5" />
          </ToolbarButton>
        )}
        <Divider />
        <ToolbarButton label={fullscreen ? "Exit full screen" : "Full screen"} onClick={onToggleFullscreen}>
          {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </ToolbarButton>
        <span ref={downloadRef} className="relative inline-flex">
          <ToolbarButton
            label="Download"
            pressed={downloadOpen}
            onClick={() => setDownloadOpen((open) => !open)}
          >
            <Download className="h-3.5 w-3.5" />
          </ToolbarButton>
          {downloadOpen && (
            <div
              role="menu"
              aria-label="Download"
              className="absolute right-0 top-full z-50 mt-1.5 min-w-48 rounded-md border border-border bg-popover py-1 shadow-md"
            >
              <button
                type="button"
                role="menuitem"
                className="block w-full px-3 py-1.5 text-left text-xs text-popover-foreground hover:bg-accent"
                onClick={() => {
                  setDownloadOpen(false);
                  onDownloadOriginal();
                }}
              >
                Original PDF
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!hasHighlights}
                className="block w-full px-3 py-1.5 text-left text-xs text-popover-foreground hover:bg-accent disabled:opacity-40"
                onClick={() => {
                  setDownloadOpen(false);
                  onDownloadHighlighted();
                }}
              >
                PDF with highlights
              </button>
            </div>
          )}
        </span>
        <ToolbarButton label="Print" onClick={onPrint}>
          <Printer className="h-3.5 w-3.5" />
        </ToolbarButton>
      </div>

      {findOpen && (
        <Panel>
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            aria-label="Find in document"
            autoFocus
            type="search"
            value={findQuery}
            onChange={(event) => onFindQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                if (event.shiftKey) onFindPrev();
                else onFindNext();
              }
              if (event.key === "Escape") onCloseFind();
            }}
            placeholder="Find in document"
            className="h-7 w-52 max-w-full rounded-md border border-border bg-background px-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
          <span aria-live="polite" className="min-w-14 text-center text-xs tabular-nums text-muted-foreground">
            {findStatus}
          </span>
          <ToolbarButton label="Previous match" disabled={findCount === 0} onClick={onFindPrev}>
            <ChevronLeft className="h-3.5 w-3.5" />
          </ToolbarButton>
          <ToolbarButton label="Next match" disabled={findCount === 0} onClick={onFindNext}>
            <ChevronRight className="h-3.5 w-3.5" />
          </ToolbarButton>
          <ToolbarButton label="Match case" pressed={findCaseSensitive} onClick={onFindCaseSensitive}>
            <CaseSensitive className="h-3.5 w-3.5" />
          </ToolbarButton>
          <ToolbarButton label="Close search" onClick={onCloseFind}>
            <X className="h-3.5 w-3.5" />
          </ToolbarButton>
        </Panel>
      )}

      {highlightMode && (
        <Panel>
          <p className="text-xs text-muted-foreground">Highlight color</p>
          <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Highlight color">
            {HIGHLIGHT_COLORS.map((color) => (
              <button
                key={color.id}
                type="button"
                role="radio"
                aria-checked={highlightColor === color.id}
                aria-label={color.label}
                title={color.label}
                onClick={() => onHighlightColor(color.id)}
                className={`h-5 w-5 rounded-full border border-black/15 ${
                  highlightColor === color.id ? "ring-2 ring-foreground/50 ring-offset-2 ring-offset-card" : ""
                }`}
                style={{ background: color.swatch }}
              />
            ))}
          </div>
          <span className="hidden h-4 w-px bg-border sm:block" />
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Thickness
            <input
              type="range"
              min={1}
              max={5}
              value={highlightThickness}
              aria-label="Highlight thickness"
              title="Highlight thickness"
              onChange={(event) => onHighlightThickness(Number(event.target.value))}
              className="h-1 w-20 accent-primary"
            />
          </label>
          <span className="hidden h-4 w-px bg-border sm:block" />
          <label className="flex items-center gap-2 text-xs text-muted-foreground" title="Show all highlights">
            Show all
            <input
              type="checkbox"
              checked={showHighlights}
              onChange={(event) => onShowHighlights(event.target.checked)}
              className="accent-primary"
            />
          </label>
        </Panel>
      )}
    </div>
  );
}
