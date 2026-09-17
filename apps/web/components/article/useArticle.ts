"use client";

import { useEffect, useRef, useState } from "react";

import {
  ArticleActionError,
  ArticleRead,
  NoteProposalRead,
  acceptArticleProposal,
  discardArticleProposal,
  evaluateArticle,
  extendArticle,
  generateArticle,
  getArticle,
  patchArticle,
} from "@/lib/api";

export type ArticleBusy = "generate" | "evaluate" | "extend";

const AUTOSAVE_DEBOUNCE_MS = 750;

export function useArticle(projectId: string, onEvaluated?: () => void) {
  const [article, setArticle] = useState<ArticleRead | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<ArticleBusy | null>(null);
  const [saveError, setSaveError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<NoteProposalRead | null>(null);
  const onEvaluatedRef = useRef(onEvaluated);
  onEvaluatedRef.current = onEvaluated;
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadedRef = useRef(false);

  useEffect(() => {
    getArticle(projectId).then((result) => {
      setArticle(result);
      setTitle(result.title);
      setContent(result.content);
      setProposal(result.pending_proposal);
      loadedRef.current = true;
      setLoaded(true);
    });
  }, [projectId]);

  function scheduleSave(nextTitle: string, nextContent: string) {
    if (!loadedRef.current || !article) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      patchArticle(article.id, { title: nextTitle, content: nextContent })
        .then((saved) => {
          setArticle(saved);
          setSaveError(false);
        })
        .catch(() => setSaveError(true));
    }, AUTOSAVE_DEBOUNCE_MS);
  }

  function updateTitle(value: string) {
    setTitle(value);
    scheduleSave(value, content);
  }

  function updateContent(value: string) {
    setContent(value);
    scheduleSave(title, value);
  }

  async function generate() {
    setBusy("generate");
    setError(null);
    try {
      const next = await generateArticle(projectId);
      setArticle(next);
      setTitle(next.title);
      setContent(next.content);
      setProposal(next.pending_proposal);
    } catch (err) {
      setError(err instanceof ArticleActionError ? err.message : "Article generation failed.");
    } finally {
      setBusy(null);
    }
  }

  async function evaluate() {
    if (!article) return;
    setBusy("evaluate");
    setError(null);
    try {
      const evaluation = await evaluateArticle(article.id);
      setArticle({ ...article, evaluation });
      onEvaluatedRef.current?.();
    } catch (err) {
      setError(err instanceof ArticleActionError ? err.message : "Evaluation failed.");
    } finally {
      setBusy(null);
    }
  }

  async function extend(selectedPassage: string) {
    const passage = selectedPassage.trim();
    if (!article || !passage) {
      setError("Select a passage in the article first.");
      return;
    }
    setBusy("extend");
    setError(null);
    try {
      const next = await extendArticle(article.id, {
        selected_passage: passage,
        selection_start: 0,
        selection_end: passage.length,
      });
      setProposal(next);
    } catch (err) {
      setError(err instanceof ArticleActionError ? err.message : "The extender failed to respond.");
    } finally {
      setBusy(null);
    }
  }

  async function accept() {
    if (!article) return;
    setBusy("extend");
    try {
      const next = await acceptArticleProposal(article.id);
      setArticle(next);
      setTitle(next.title);
      setContent(next.content);
      setProposal(null);
    } catch (err) {
      setError(err instanceof ArticleActionError ? err.message : "Could not accept the suggestion.");
    } finally {
      setBusy(null);
    }
  }

  async function discard() {
    if (!article) return;
    await discardArticleProposal(article.id);
    setProposal(null);
  }

  return {
    article,
    title,
    content,
    loaded,
    busy,
    saveError,
    error,
    proposal,
    updateTitle,
    updateContent,
    generate,
    evaluate,
    extend,
    accept,
    discard,
  };
}
