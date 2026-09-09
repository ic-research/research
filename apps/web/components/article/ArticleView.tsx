"use client";

import { FileText, RefreshCw, Sparkles } from "lucide-react";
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

export function ArticleView({ documentId }: { documentId: string }) {
  const [article, setArticle] = useState<ArticleRead | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getArticle(documentId).then((result) => {
      setArticle(result);
      setLoaded(true);
    });
  }, [documentId]);

  async function handleGenerate() {
    setBusy(true);
    setError(null);
    try {
      setArticle(await generateArticle(documentId));
    } catch (err) {
      setError(err instanceof ArticleActionError ? err.message : "Article generation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleEvaluate() {
    if (!article) return;
    setBusy(true);
    setError(null);
    try {
      const evaluation = await evaluateArticle(article.id);
      setArticle({ ...article, evaluation });
    } catch (err) {
      setError(err instanceof ArticleActionError ? err.message : "Evaluation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevise(index: number, instruction: string | null) {
    if (!article) return;
    setBusy(true);
    setError(null);
    try {
      setArticle(await reviseSection(article.id, index, instruction));
    } catch (err) {
      setError(err instanceof ArticleActionError ? err.message : "Section revision failed.");
    } finally {
      setBusy(false);
    }
  }

  if (!loaded) {
    return <p className="text-sm text-muted-foreground">Loading article...</p>;
  }

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-foreground">Article</h2>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleGenerate}
            disabled={busy}
            className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            {article ? <RefreshCw className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
            {article ? "Regenerate" : "Generate article"}
          </button>
          {article && (
            <button
              type="button"
              onClick={handleEvaluate}
              disabled={busy}
              className="rounded-full border border-border px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              Evaluate
            </button>
          )}
        </div>
      </div>

      {error && <p className="text-xs text-destructive">{error}</p>}

      {!article && !error && (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
          <FileText className="h-8 w-8 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">No article yet — write some notes, then generate one.</p>
        </div>
      )}

      {article && (
        <>
          <h3 className="text-base font-semibold text-foreground">{article.title}</h3>
          {article.sections.map((section, index) => (
            <div key={index} className="border-t border-border pt-2">
              <h4 className="text-sm font-medium text-foreground">{section.heading}</h4>
              <p className="whitespace-pre-wrap text-sm text-muted-foreground">{section.content}</p>
              <SectionReviseControl
                busy={busy}
                onRevise={(instruction) => handleRevise(index, instruction)}
              />
            </div>
          ))}
          {article.evaluation && <EvaluationPanel evaluation={article.evaluation} />}
        </>
      )}
    </div>
  );
}
