"use client";

import { useEffect, useRef, useState } from "react";

import { useToast } from "@/components/toast/ToastProvider";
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
  const { showToast } = useToast();
  const [article, setArticle] = useState<ArticleRead | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<ArticleBusy | null>(null);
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
        .then((saved) => setArticle(saved))
        .catch(() => showToast("Not saved — will retry on your next edit.", "error"));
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
    try {
      const next = await generateArticle(projectId);
      setArticle(next);
      setTitle(next.title);
      setContent(next.content);
      setProposal(next.pending_proposal);
    } catch (err) {
      showToast(err instanceof ArticleActionError ? err.message : "Article generation failed.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function evaluate() {
    if (!article) return;
    setBusy("evaluate");
    try {
      const evaluation = await evaluateArticle(article.id);
      setArticle({ ...article, evaluation });
      onEvaluatedRef.current?.();
    } catch (err) {
      showToast(err instanceof ArticleActionError ? err.message : "Evaluation failed.", "error");
    } finally {
      setBusy(null);
    }
  }

  async function extend(selectedPassage: string) {
    const passage = selectedPassage.trim();
    if (!article || !passage) {
      showToast("Select a passage in the article first.", "error");
      return;
    }
    setBusy("extend");
    try {
      const next = await extendArticle(article.id, {
        selected_passage: passage,
        selection_start: 0,
        selection_end: passage.length,
      });
      setProposal(next);
    } catch (err) {
      showToast(err instanceof ArticleActionError ? err.message : "The extender failed to respond.", "error");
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
      // The backend deletes the proposal on both the 404 (already gone) and
      // 409 (article changed since) paths, so it can't be retried — clear it
      // here too rather than leaving a dead suggestion on screen.
      setProposal(null);
      showToast(err instanceof ArticleActionError ? err.message : "Could not accept the suggestion.", "error");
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
