"use client";

import { useEffect, useRef, useState } from "react";

import { useToast } from "@/components/toast/ToastProvider";
import {
  ArticleActionError,
  ArticleRead,
  CitationStyle,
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
// While the API looks up papers' authors after a load (lookup_pending), the
// article is fetched again this often, a few times at most (specs/011).
const LOOKUP_REFRESH_MS = 3_000;
const LOOKUP_REFRESH_TRIES = 5;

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
  const [stylePending, setStylePending] = useState(false);
  // Autosaves and style changes both PATCH the article and get the whole
  // article back. Responses can arrive out of order, so one sent earlier is
  // never applied over a later one (an autosave answered after a style
  // change would otherwise bring the old style back).
  const sentRef = useRef(0);
  const appliedRef = useRef(0);
  const lookupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lookupTriesRef = useRef(0);

  useEffect(() => () => {
    if (lookupTimerRef.current) clearTimeout(lookupTimerRef.current);
  }, []);

  /** If the API is still looking up authors, fetch the article again soon,
   * so the names appear without the researcher doing anything. */
  function followLookup(next: ArticleRead) {
    if (!next.citation_display?.lookup_pending) {
      lookupTriesRef.current = 0;
      return;
    }
    if (lookupTriesRef.current >= LOOKUP_REFRESH_TRIES) return;
    if (lookupTimerRef.current) clearTimeout(lookupTimerRef.current);
    // Counted when the fetch happens, not when it's scheduled: a load that
    // runs twice (React's development double-mount) would spend two tries.
    lookupTimerRef.current = setTimeout(() => {
      lookupTriesRef.current += 1;
      void refresh();
    }, LOOKUP_REFRESH_MS);
  }

  function patchAndApply(body: Parameters<typeof patchArticle>[1]): Promise<ArticleRead> {
    if (!article) return Promise.reject(new Error("no_article"));
    const sequence = ++sentRef.current;
    return patchArticle(article.id, body).then((saved) => {
      if (sequence > appliedRef.current) {
        appliedRef.current = sequence;
        setArticle(saved);
      }
      return saved;
    });
  }

  useEffect(() => {
    getArticle(projectId).then((result) => {
      setArticle(result);
      setTitle(result.title);
      setContent(result.content);
      setProposal(result.pending_proposal);
      loadedRef.current = true;
      setLoaded(true);
      followLookup(result);
    });
  }, [projectId]);

  function scheduleSave(nextTitle: string, nextContent: string) {
    if (!loadedRef.current || !article) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      patchAndApply({ title: nextTitle, content: nextContent }).catch(() =>
        showToast("Not saved — will retry on your next edit.", "error"),
      );
    }, AUTOSAVE_DEBOUNCE_MS);
  }

  /** Reload the article's citation data after a paper's details changed
   * (specs/011, T012). Only `article` is replaced, never the text being
   * edited, and an older answer never lands over a newer one. */
  async function refresh() {
    const sequence = ++sentRef.current;
    try {
      const next = await getArticle(projectId);
      if (sequence > appliedRef.current) {
        appliedRef.current = sequence;
        setArticle(next);
      }
      followLookup(next);
    } catch {
      showToast("Couldn't update the references. Reload to see the change.", "error");
    }
  }

  /** Switch how citations read (specs/011-author-year-citations). Only the
   * article's style and display data change; the text being edited is the
   * editor's own. Switching to author-year may look up older imports'
   * authors on the server, which can take a few seconds. */
  async function changeCitationStyle(style: CitationStyle) {
    if (!article || style === article.citation_style) return;
    setStylePending(true);
    try {
      await patchAndApply({ citation_style: style });
    } catch {
      showToast("Couldn't change the citation style. Try again.", "error");
    } finally {
      setStylePending(false);
    }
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
    stylePending,
    changeCitationStyle,
    refresh,
    updateTitle,
    updateContent,
    generate,
    evaluate,
    extend,
    accept,
    discard,
  };
}
