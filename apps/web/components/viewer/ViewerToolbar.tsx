"use client";

import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import {
  CaseSensitive,
  Check,
  ChevronLeft,
  ChevronRight,
  Crop,
  Download,
  FileText,
  Highlighter,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  Search,
} from "lucide-react";

export const HIGHLIGHT_COLORS = [
  { id: "teal", label: "Teal", swatch: "#3D8B82", css: "rgb(var(--primary) / 0.42)" },
  { id: "yellow", label: "Yellow", swatch: "#F5C400", css: "rgba(250, 204, 21, 0.5)" },
  { id: "cyan", label: "Cyan", swatch: "#22D3EE", css: "rgba(34, 211, 238, 0.42)" },
  { id: "green", label: "Green", swatch: "#4ADE80", css: "rgba(74, 222, 128, 0.45)" },
  { id: "magenta", label: "Magenta", swatch: "#F472B6", css: "rgba(244, 114, 182, 0.42)" },
  { id: "red", label: "Red", swatch: "#F87171", css: "rgba(248, 113, 113, 0.45)" },
] as const;

function swatchIsLight(hex: string) {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 165;
}

export type HighlightColorId = (typeof HIGHLIGHT_COLORS)[number]["id"];

/** Marker cursor for highlight-tool mode; fill follows the chosen ink, tip is the hotspot. */
export function highlighterCursorValue(colorId: HighlightColorId): string {
  const fill = HIGHLIGHT_COLORS.find((color) => color.id === colorId)?.swatch ?? HIGHLIGHT_COLORS[0].swatch;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <g fill="none" stroke-linejoin="round" stroke-linecap="round">
      <path d="M5 28 13 15.2 18.6 18.8 9.2 30Z" fill="#fff" stroke="#fff" stroke-width="3.2"/>
      <path d="M13 15.2 22.2 6.2 26.8 10.8 18.6 18.8Z" fill="#fff" stroke="#fff" stroke-width="3.2"/>
      <path d="M5 28 13 15.2 18.6 18.8 9.2 30Z" fill="${fill}" stroke="#111827" stroke-width="1.35"/>
      <path d="M13 15.2 22.2 6.2 26.8 10.8 18.6 18.8Z" fill="${fill}" stroke="#111827" stroke-width="1.35"/>
      <path d="M22.2 6.2 25.2 3.4 28.8 7.2 26.8 10.8Z" fill="#f4f1ea" stroke="#111827" stroke-width="1.35"/>
    </g>
  </svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}") 5 28, crosshair`;
}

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
      {!pressed && (
        <span
          role="tooltip"
          className="pointer-events-none absolute left-1/2 top-full z-50 mt-1.5 -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-popover px-2 py-1 text-[11px] text-popover-foreground opacity-0 shadow-sm transition-opacity group-hover/tip:opacity-100"
        >
          {label}
        </span>
      )}
    </span>
  );
}

function Dropdown({
  align = "center",
  label,
  role = "dialog",
  className = "",
  panelRef,
  children,
}: {
  align?: "left" | "center" | "right";
  label: string;
  role?: "dialog" | "menu";
  className?: string;
  panelRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  const alignClass =
    align === "right" ? "right-0" : align === "left" ? "left-0" : "left-1/2 -translate-x-1/2";
  return (
    <div
      ref={panelRef}
      role={role}
      aria-label={label}
      className={`absolute top-full z-50 mt-1.5 overflow-hidden rounded-lg border border-border/80 bg-popover text-popover-foreground shadow-[0_10px_40px_rgba(0,0,0,0.38)] ${alignClass} ${className}`}
    >
      {children}
    </div>
  );
}

function FieldLabel({ children }: { children: ReactNode }) {
  return (
    <span className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
      {children}
    </span>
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
  highlightMenuOpen,
  highlightColor,
  highlightThickness,
  showHighlights,
  onToggleHighlight,
  onCloseHighlight,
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
  highlightMenuOpen: boolean;
  highlightColor: HighlightColorId;
  highlightThickness: number;
  showHighlights: boolean;
  onToggleHighlight: () => void;
  onCloseHighlight: () => void;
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
  const searchRef = useRef<HTMLSpanElement>(null);
  const searchPanelRef = useRef<HTMLDivElement>(null);
  const highlightRef = useRef<HTMLSpanElement>(null);
  const highlightPanelRef = useRef<HTMLDivElement>(null);
  const downloadRef = useRef<HTMLSpanElement>(null);
  const downloadPanelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (findOpen || highlightMode || captureMode) setDownloadOpen(false);
  }, [findOpen, highlightMode, captureMode]);

  useEffect(() => {
    const popoverOpen = downloadOpen || findOpen || highlightMode;
    if (!popoverOpen) return;
    function inPair(trigger: HTMLElement | null, panel: HTMLElement | null, target: Node) {
      return Boolean(trigger?.contains(target) || panel?.contains(target));
    }
    function onClick(event: MouseEvent) {
      const target = event.target as Node;
      if (downloadOpen && !inPair(downloadRef.current, downloadPanelRef.current, target)) {
        setDownloadOpen(false);
      }
      if (findOpen && !inPair(searchRef.current, searchPanelRef.current, target)) onCloseFind();
      if (highlightMode) {
        const el = target instanceof Element ? target : target.parentElement;
        if (!el?.closest("[data-viewer-root]")) onCloseHighlight();
      }
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (downloadOpen) setDownloadOpen(false);
      else if (findOpen) onCloseFind();
      else if (highlightMode) onCloseHighlight();
    }
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [downloadOpen, findOpen, highlightMode, onCloseFind, onCloseHighlight]);

  const findStatus = !findQuery.trim()
    ? ""
    : findBusy
      ? "Searching…"
      : findCount === 0
        ? "0 of 0"
        : `${findIndex + 1} of ${findCount}`;

  return (
    <div className="relative z-20 mb-2 shrink-0 overflow-visible">
      <div className="flex flex-wrap items-center justify-center gap-0.5 rounded-md border border-border bg-card/95 px-1.5 py-1">
        <span ref={searchRef} className="relative inline-flex">
          <ToolbarButton label="Search" pressed={findOpen} onClick={onToggleFind}>
            <Search className="h-3.5 w-3.5" />
          </ToolbarButton>
        </span>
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
        <span ref={highlightRef} className="relative inline-flex">
          <ToolbarButton label="Highlight" pressed={highlightMode} onClick={onToggleHighlight}>
            <Highlighter className="h-3.5 w-3.5" />
          </ToolbarButton>
        </span>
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
            onClick={() => {
              setDownloadOpen((open) => !open);
              if (!downloadOpen) {
                if (highlightMode) onCloseHighlight();
                if (findOpen) onCloseFind();
                if (captureMode) onToggleCapture();
              }
            }}
          >
            <Download className="h-3.5 w-3.5" />
          </ToolbarButton>
        </span>
        <ToolbarButton label="Print" onClick={onPrint}>
          <Printer className="h-3.5 w-3.5" />
        </ToolbarButton>
      </div>

      {findOpen && (
        <Dropdown panelRef={searchPanelRef} label="Search document" className="w-[272px] p-2.5">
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
            className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
          <div className="mt-2 flex items-center justify-between gap-2">
            <span aria-live="polite" className="min-w-0 truncate text-[11px] tabular-nums text-muted-foreground">
              {findStatus || "Type to search"}
            </span>
            <div className="flex items-center">
              <ToolbarButton label="Previous match" disabled={findCount === 0} onClick={onFindPrev}>
                <ChevronLeft className="h-3.5 w-3.5" />
              </ToolbarButton>
              <ToolbarButton label="Next match" disabled={findCount === 0} onClick={onFindNext}>
                <ChevronRight className="h-3.5 w-3.5" />
              </ToolbarButton>
              <ToolbarButton label="Match case" pressed={findCaseSensitive} onClick={onFindCaseSensitive}>
                <CaseSensitive className="h-3.5 w-3.5" />
              </ToolbarButton>
            </div>
          </div>
        </Dropdown>
      )}

      {highlightMenuOpen && (
        <Dropdown panelRef={highlightPanelRef} label="Highlight options" className="w-[232px] p-3">
          <div className="space-y-3">
            <div>
              <FieldLabel>Color</FieldLabel>
              <div className="mt-2 flex items-center justify-between" role="radiogroup" aria-label="Highlight color">
                {HIGHLIGHT_COLORS.map((color) => {
                  const selected = highlightColor === color.id;
                  return (
                    <button
                      key={color.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={color.label}
                      title={color.label}
                      onClick={() => onHighlightColor(color.id)}
                      className={`relative flex h-7 w-7 items-center justify-center rounded-full shadow-[inset_0_-1px_1px_rgba(0,0,0,0.28)] transition hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        selected ? "ring-2 ring-white/85 ring-offset-2 ring-offset-popover" : "opacity-80 hover:opacity-100"
                      }`}
                      style={{ background: color.swatch }}
                    >
                      {selected && (
                        <Check
                          className={`h-3 w-3 drop-shadow-[0_1px_1px_rgba(0,0,0,0.35)] ${
                            swatchIsLight(color.swatch) ? "text-black/75" : "text-white"
                          }`}
                          strokeWidth={3}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between">
                <FieldLabel>Thickness</FieldLabel>
                <span className="text-[11px] tabular-nums text-foreground/80">{highlightThickness}</span>
              </div>
              <input
                type="range"
                min={1}
                max={5}
                value={highlightThickness}
                aria-label="Highlight thickness"
                title="Highlight thickness"
                onChange={(event) => onHighlightThickness(Number(event.target.value))}
                className="h-1.5 w-full accent-primary"
              />
            </div>
            <label className="flex cursor-pointer items-center justify-between border-t border-border/70 pt-2.5 text-xs text-foreground">
              Show all
              <input
                type="checkbox"
                checked={showHighlights}
                onChange={(event) => onShowHighlights(event.target.checked)}
                className="accent-primary"
                title="Show all highlights"
              />
            </label>
          </div>
        </Dropdown>
      )}

      {downloadOpen && (
        <Dropdown panelRef={downloadPanelRef} role="menu" label="Download" className="w-[232px] p-1">
          <button
            type="button"
            role="menuitem"
            aria-label="Original PDF"
            className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left text-popover-foreground hover:bg-accent"
            onClick={() => {
              setDownloadOpen(false);
              onDownloadOriginal();
            }}
          >
            <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <span>
              <span className="block text-xs font-medium">Original PDF</span>
              <span className="mt-0.5 block text-[11px] text-muted-foreground">The source file</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            aria-label="PDF with highlights"
            disabled={!hasHighlights}
            className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left text-popover-foreground hover:bg-accent disabled:opacity-40"
            onClick={() => {
              setDownloadOpen(false);
              onDownloadHighlighted();
            }}
          >
            <Highlighter className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <span>
              <span className="block text-xs font-medium">PDF with highlights</span>
              <span className="mt-0.5 block text-[11px] text-muted-foreground">
                {hasHighlights ? "Includes your marks" : "Mark a passage first"}
              </span>
            </span>
          </button>
        </Dropdown>
      )}
    </div>
  );
}

