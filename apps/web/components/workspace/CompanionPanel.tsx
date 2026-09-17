"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { PanelRightClose, PenLine } from "lucide-react";

export type CompanionTab = "chat" | "notes";

const TABS: { id: CompanionTab; label: string }[] = [
  { id: "chat", label: "Chat" },
  { id: "notes", label: "Notes" },
];

/**
 * Companion column for a document: Chat and Notes share one full-height pane.
 * Inactive panels stay mounted (hidden) so notes autosave state and chat
 * history survive tab switches and collapsing the pane. Write lives in the
 * studio at /projects/[id]/write, reached from the Write action here.
 */
export function CompanionPanel({
  tab,
  onTabChange,
  onCollapse,
  writeHref,
  writeDisabled = false,
  chatDisabled = false,
  lock,
  chat,
  notes,
}: {
  tab: CompanionTab;
  onTabChange: (tab: CompanionTab) => void;
  onCollapse: () => void;
  writeHref: string;
  writeDisabled?: boolean;
  chatDisabled?: boolean;
  lock?: { kicker: string; title: string; body: string } | null;
  chat: ReactNode;
  notes: ReactNode;
}) {
  const locked = Boolean(lock);

  return (
    <aside
      className={`flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-border ${
        tab === "chat" && !locked ? "bg-ai-muted" : "bg-card"
      }`}
    >
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2">
        <div role="tablist" aria-label="Companion" className="flex min-w-0 flex-1 gap-1">
          {TABS.map((item) => {
            const selected = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`companion-panel-${item.id}`}
                id={`companion-tab-${item.id}`}
                disabled={item.id === "chat" ? locked || chatDisabled : false}
                onClick={() => onTabChange(item.id)}
                className={`border-b-2 px-3 py-2.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  selected
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
        <WriteLink href={writeHref} disabled={writeDisabled} />
        <button
          type="button"
          onClick={onCollapse}
          aria-label="Hide companion"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <PanelRightClose className="h-4 w-4" />
        </button>
      </div>

      {lock ? (
        <div className="flex min-h-0 flex-1 flex-col justify-center px-6 py-8">
          <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {lock.kicker}
          </p>
          <h2 className="mt-1.5 text-sm font-medium tracking-tight text-foreground">{lock.title}</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{lock.body}</p>
        </div>
      ) : (
        <>
          <CompanionPane id="chat" active={tab === "chat"}>
            {chat}
          </CompanionPane>
          <CompanionPane id="notes" active={tab === "notes"}>
            {notes}
          </CompanionPane>
        </>
      )}
    </aside>
  );
}

export function WriteLink({ href, disabled }: { href: string; disabled?: boolean }) {
  const className =
    "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground";
  if (disabled) {
    return (
      <span aria-disabled="true" className={`${className} cursor-not-allowed opacity-40`}>
        <PenLine className="h-3.5 w-3.5" />
        Write
      </span>
    );
  }
  return (
    <Link href={href} className={className}>
      <PenLine className="h-3.5 w-3.5" />
      Write
    </Link>
  );
}

function CompanionPane({
  id,
  active,
  children,
}: {
  id: CompanionTab;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <div
      role="tabpanel"
      id={`companion-panel-${id}`}
      aria-labelledby={`companion-tab-${id}`}
      hidden={!active}
      className={active ? "flex min-h-0 flex-1 flex-col overflow-hidden p-4" : undefined}
    >
      {children}
    </div>
  );
}
