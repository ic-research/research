"use client";

import { PanelRightClose } from "lucide-react";
import type { ReactNode } from "react";

export type CompanionTab = "chat" | "notes" | "write";

const TABS: { id: CompanionTab; label: string }[] = [
  { id: "chat", label: "Chat" },
  { id: "notes", label: "Notes" },
  { id: "write", label: "Write" },
];

/**
 * Single companion column for a document: Chat, Notes, and Write share one
 * full-height pane instead of three cramped columns. Inactive panels stay
 * mounted (hidden) so notes autosave state and chat history survive tab
 * switches and collapsing the pane.
 */
export function CompanionPanel({
  tab,
  onTabChange,
  onCollapse,
  chat,
  notes,
  article,
}: {
  tab: CompanionTab;
  onTabChange: (tab: CompanionTab) => void;
  onCollapse: () => void;
  chat: ReactNode;
  notes: ReactNode;
  article: ReactNode;
}) {
  return (
    <aside
      className={`flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-border ${
        tab === "chat" ? "bg-ai-muted" : "bg-card"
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
                onClick={() => onTabChange(item.id)}
                className={`border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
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
        <button
          type="button"
          onClick={onCollapse}
          aria-label="Hide companion"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <PanelRightClose className="h-4 w-4" />
        </button>
      </div>

      <CompanionPane id="chat" active={tab === "chat"}>
        {chat}
      </CompanionPane>
      <CompanionPane id="notes" active={tab === "notes"}>
        {notes}
      </CompanionPane>
      <CompanionPane id="write" active={tab === "write"}>
        {article}
      </CompanionPane>
    </aside>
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
