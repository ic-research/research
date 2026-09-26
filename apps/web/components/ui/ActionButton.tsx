"use client";

import type { LucideIcon } from "lucide-react";

/**
 * `primary` (teal): direct, researcher-triggered actions — writes straight
 * to the document (Generate/Regenerate) or produces a standalone report
 * (Evaluate). `ai` (slate): actions whose result is an AI proposal the
 * researcher must review before anything changes (Extend) — same accent
 * used by BusyOverlay and ProposalModal's "Suggested continuation".
 */
const TONE = {
  primary: {
    button: "border-primary/25 bg-primary/10 hover:bg-primary/20 hover:border-primary/40",
    icon: "text-primary",
  },
  ai: {
    button: "border-ai/30 bg-ai/10 hover:bg-ai/20 hover:border-ai/45",
    icon: "text-ai",
  },
  default: {
    button: "border-border bg-card hover:bg-accent hover:border-border",
    icon: "text-muted-foreground",
  },
} satisfies Record<string, { button: string; icon: string }>;

export function ActionButton({
  icon: Icon,
  label,
  tone,
  onClick,
  disabled,
  ariaLabel,
}: {
  icon: LucideIcon;
  label: string;
  tone: keyof typeof TONE;
  onClick: () => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium text-foreground transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${TONE[tone].button}`}
    >
      <Icon className={`h-3.5 w-3.5 ${TONE[tone].icon}`} />
      {label}
    </button>
  );
}
