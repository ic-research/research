"use client";

import { ClipboardCheck, FileText, RefreshCw, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";

import { EvaluationPanel } from "@/components/article/EvaluationPanel";
import { SectionReviseControl } from "@/components/article/SectionReviseControl";
import {
  ArticleActionError,
  ArticleRead,
  evaluateArticle,
  generateArticle,
  getArticle,
  reviseSection,
} from "@/lib/api";

type BusyAction = "generate" | "evaluate" | "revise";

function ThinkingPanel({
  kicker,
  body,
  label,
}: {
  kicker: string;
  body: string;
  label: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      className="rounded-md border border-ai/40 bg-ai-muted px-4 py-3"
    >
      <p className="text-xs font-medium uppercase tracking-wider text-ai">{kicker}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{body}</p>
      <div className="mt-3 inline-flex items-center gap-1">
        <span className="thinking-dot" />
        <span className="thinking-dot" />
        <span className="thinking-dot" />
      </div>
    </div>
  );
}

export function ArticleView({ documentId }: { documentId: string }) {
  const [article, setArticle] = useState<ArticleRead | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<BusyAction | null>(null);
  const [revisingIndex, setRevisingIndex] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getArticle(documentId).then((result) => {
      setArticle(result);
      setLoaded(true);
    });
  }, [documentId]);

  async function handleGenerate() {
    setBusy("generate");
    setError(null);
    try {
      setArticle(await generateArticle(documentId));
    } catch (err) {
      setError(err instanceof ArticleActionError ? err.message : "Article generation failed.");
    } finally {
      setBusy(null);
    }
  }

  async function handleEvaluate() {
    if (!article) return;
    setBusy("evaluate");
    setError(null);
    try {
      const evaluation = await evaluateArticle(article.id);
      setArticle({ ...article, evaluation });
    } catch (err) {
      setError(err instanceof ArticleActionError ? err.message : "Evaluation failed.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRevise(index: number, instruction: string | null) {
    if (!article) return;
    setBusy("revise");
    setRevisingIndex(index);
    setError(null);
    try {
      setArticle(await reviseSection(article.id, index, instruction));
    } catch (err) {
      setError(err instanceof ArticleActionError ? err.message : "Section revision failed.");
    } finally {
      setBusy(null);
      setRevisingIndex(null);
    }
  }

  if (!loaded) {
    return <p className="text-sm text-muted-foreground">Loading article...</p>;
  }

  const locked = busy !== null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-3 flex shrink-0 items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-foreground">Article</h2>
        {article && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleGenerate}
              disabled={locked}
              className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {busy === "generate" ? "Regenerating…" : "Regenerate"}
            </button>
            <button
              type="button"
              onClick={handleEvaluate}
              disabled={locked}
              className="inline-flex items-center gap-1.5 rounded-md bg-primary/15 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-primary/25 disabled:opacity-50"
            >
              <ClipboardCheck className="h-3.5 w-3.5 text-primary" />
              {busy === "evaluate" ? "Evaluating…" : "Evaluate"}
            </button>
          </div>
        )}
      </div>

      {error && <p className="mb-3 shrink-0 text-xs text-destructive">{error}</p>}

      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {!article && (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
            <FileText className="h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              No article yet — write some notes, then generate one.
            </p>
            <button
              type="button"
              onClick={handleGenerate}
              disabled={locked}
              className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {busy === "generate" ? "Generating…" : "Generate article"}
            </button>
            {busy === "generate" && (
              <div className="w-full max-w-sm text-left">
                <ThinkingPanel
                  kicker="Generating"
                  body="Drafting an article from your notes."
                  label="Generating article"
                />
              </div>
            )}
          </div>
        )}

        {article && busy === "generate" && (
          <div className="mb-3">
            <ThinkingPanel
              kicker="Regenerating"
              body="Drafting from your notes. The current article stays until this finishes."
              label="Regenerating article"
            />
          </div>
        )}

        {article && busy === "evaluate" && (
          <div className="mb-3">
            <ThinkingPanel
              kicker="Evaluating"
              body="Checking coverage and unsupported claims against the paper."
              label="Evaluating article"
            />
          </div>
        )}

        {article && (
          <>
            <h3 className="text-base font-semibold text-foreground">{article.title}</h3>
            {article.sections.map((section, index) => (
              <div key={index} className="mt-3 border-t border-border pt-2">
                <h4 className="text-sm font-medium text-foreground">{section.heading}</h4>
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                  {section.content}
                </p>
                <SectionReviseControl
                  busy={locked}
                  revising={revisingIndex === index}
                  onRevise={(instruction) => handleRevise(index, instruction)}
                />
              </div>
            ))}
            {article.evaluation && (
              <div className="mt-3">
                <EvaluationPanel evaluation={article.evaluation} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
