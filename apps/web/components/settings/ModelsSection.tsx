"use client";

import { AlertTriangle, CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useState } from "react";

import { type BedrockList, type Choice, ModelPicker } from "@/components/settings/ModelPicker";
import {
  type CatalogProvider,
  ProviderSettingsError,
  type TaskId,
  testProviderModel,
} from "@/lib/api";

export const TASKS: { id: TaskId; title: string; description: string }[] = [
  { id: "chat", title: "Chat", description: "Answers questions about your papers, including attached figures." },
  { id: "writing", title: "Article writing", description: "Drafts and regenerates the article." },
  { id: "evaluate", title: "Evaluate", description: "Checks a draft against your notes." },
  { id: "extend", title: "Extend", description: "Continues a passage in the notes or the article." },
];

/**
 * Which model does each job (specs/013-bedrock-models, User Story 2): one
 * default, and each task either follows it or has its own model, from any
 * provider with a key.
 */
export function ModelsSection({
  defaultChoice,
  overrides,
  catalog,
  ready,
  choosable,
  bedrock,
  providerLabels,
  onDefault,
  onOverride,
}: {
  defaultChoice: Choice;
  overrides: Record<TaskId, Choice | null>;
  catalog: CatalogProvider[];
  /** Providers set up as saved: what Test can call. */
  ready: Record<string, boolean>;
  /** Also those with a key typed here, saved along with the choice. */
  choosable: Record<string, boolean>;
  bedrock: BedrockList;
  providerLabels: Record<string, string>;
  onDefault: (choice: Choice) => void;
  onOverride: (task: TaskId, choice: Choice | null) => void;
}) {
  const pickerProps = { catalog, ready: choosable, bedrock };
  const name = (choice: Choice) => `${providerLabels[choice.provider] ?? choice.provider} · ${modelName(choice, bedrock)}`;

  return (
    <section aria-labelledby="models-heading">
      <h2 id="models-heading" className="text-base font-semibold text-foreground">
        Models
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Which model does each job. A task uses the default until you give it its own.
      </p>

      <div className="mt-5 divide-y divide-border border-y border-border">
        <Row title="Default" description="Used by every task that doesn't have its own model." strong>
          <div className="flex flex-wrap items-start gap-2">
            <ModelPicker label="Default" value={defaultChoice} onChange={onDefault} {...pickerProps} />
            <TestButton task="default" choice={defaultChoice} ready={ready} />
          </div>
        </Row>

        {TASKS.map((task) => {
          const own = overrides[task.id];
          const effective = own ?? defaultChoice;
          return (
            <Row key={task.id} title={task.title} description={task.description}>
              {own ? (
                <div className="flex flex-wrap items-start gap-2">
                  <ModelPicker
                    label={task.title}
                    value={own}
                    onChange={(choice) => onOverride(task.id, choice)}
                    {...pickerProps}
                  />
                  <TestButton task={task.id} choice={own} ready={ready} />
                  <button
                    type="button"
                    onClick={() => onOverride(task.id, null)}
                    className="h-[38px] rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    Use default
                  </button>
                </div>
              ) : (
                <div className="flex min-h-[38px] flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="min-w-0 text-sm text-muted-foreground">
                    Uses the default
                    <span className="text-foreground"> · {name(defaultChoice)}</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => onOverride(task.id, { ...defaultChoice })}
                    className="ml-auto rounded-md px-2.5 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-accent"
                  >
                    Choose a model
                  </button>
                </div>
              )}
              {task.id === "chat" && effective.accepts_images === false && (
                <p className="mt-2 flex items-start gap-1.5 text-xs text-warning">
                  <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
                  This model can&rsquo;t read images, so figures attached in Chat won&rsquo;t reach it.
                </p>
              )}
            </Row>
          );
        })}
      </div>
    </section>
  );
}

function modelName(choice: Choice, bedrock: BedrockList): string {
  if (choice.provider === "bedrock" && bedrock.status === "ready") {
    return bedrock.chat.find((entry) => entry.id === choice.model)?.name ?? choice.model;
  }
  return choice.model || "no model";
}

function Row({
  title,
  description,
  strong = false,
  children,
}: {
  title: string;
  description: string;
  strong?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-x-8 gap-y-3 py-5 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <div>
        <h3 className={`text-sm text-foreground ${strong ? "font-semibold" : "font-medium"}`}>{title}</h3>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{description}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

type TestState = { of: string } & (
  | { status: "running" }
  | { status: "ok"; latency: number }
  | { status: "failed"; message: string }
);

/** Runs one tiny request on what the row shows now, saved or not (FR-008). */
function TestButton({ task, choice, ready }: { task: TaskId | "default"; choice: Choice; ready: Record<string, boolean> }) {
  const [result, setResult] = useState<TestState | null>(null);
  const of = `${choice.provider}|${choice.model.trim()}`;
  // A result is for the model it ran on: another choice hasn't been tested.
  const state = result?.of === of ? result : null;
  const canRun = Boolean(ready[choice.provider] && choice.model.trim());

  async function run() {
    setResult({ of, status: "running" });
    try {
      const answer = await testProviderModel({ task, provider: choice.provider, model: choice.model.trim() });
      setResult(
        answer.ok
          ? { of, status: "ok", latency: answer.latency_ms ?? 0 }
          : { of, status: "failed", message: answer.message ?? "The test failed." },
      );
    } catch (err) {
      setResult({
        of,
        status: "failed",
        message: err instanceof ProviderSettingsError ? err.message : "Could not run the test.",
      });
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void run()}
        disabled={!canRun || state?.status === "running"}
        title={
          canRun
            ? "Sends one tiny request to this model (billed by the provider)."
            : "Add this provider's key under Keys, and save, to test it."
        }
        className="inline-flex h-[38px] items-center gap-1.5 rounded-md border border-border px-3 text-sm text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
      >
        {state?.status === "running" && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
        {state?.status === "running" ? "Testing…" : "Test"}
      </button>
      <div role="status" className="basis-full empty:hidden">
        {state?.status === "ok" && (
          <p className="flex items-center gap-1.5 text-xs text-success">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
            Works · answered in {(state.latency / 1000).toFixed(1)} s
          </p>
        )}
        {state?.status === "failed" && (
          <p className="flex items-start gap-1.5 text-xs leading-relaxed text-destructive">
            <XCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
            {state.message}
          </p>
        )}
      </div>
    </>
  );
}
