"use client";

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
    return <p className="text-sm text-gray-500">Loading article...</p>;
  }

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-gray-700">Article</h2>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleGenerate}
            disabled={busy}
            className="rounded-md border border-gray-300 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-50"
          >
            {article ? "Regenerate" : "Generate article"}
          </button>
          {article && (
            <button
              type="button"
              onClick={handleEvaluate}
              disabled={busy}
              className="rounded-md border border-gray-300 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-50"
            >
              Evaluate
            </button>
          )}
        </div>
      </div>

      {error && <p className="text-xs text-red-600">{error}</p>}

      {!article && !error && (
        <p className="text-sm text-gray-500">No article yet — write some notes, then generate one.</p>
      )}

      {article && (
        <>
          <h3 className="text-base font-semibold text-gray-900">{article.title}</h3>
          {article.sections.map((section, index) => (
            <div key={index} className="border-t border-gray-100 pt-2">
              <h4 className="text-sm font-medium text-gray-800">{section.heading}</h4>
              <p className="whitespace-pre-wrap text-sm text-gray-700">{section.content}</p>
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
