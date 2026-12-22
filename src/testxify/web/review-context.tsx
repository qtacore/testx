import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  confirmReviewComment,
  createReviewDraft,
  deleteReviewDraft,
  fetchReviewState,
  submitReviewRound,
  updateReviewDraft,
} from '@testxify/source';
import { reviewTargetKey } from './review-targets.ts';
import type { ReviewAnchor, ReviewComment, ReviewDraft, ReviewState } from './types.ts';

export interface ReviewRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ReviewOverlayRequest {
  anchor: ReviewAnchor;
  placement: { rect?: ReviewRect; point?: { x: number; y: number } };
  mode: 'composer' | 'threads';
}

export interface ReviewThreads {
  drafts: ReviewDraft[];
  comments: ReviewComment[];
}

const EMPTY_THREADS: ReviewThreads = { drafts: [], comments: [] };

export interface ReviewControllerOptions {
  range: string;
  rangeKey?: string;
  active: boolean;
  onRefreshDiff?: () => void;
  onOpenIssues?: () => void;
}

export interface ReviewContextValue {
  enabled: boolean;
  state: ReviewState | null;
  error: string | null;
  busy: boolean;
  overlay: ReviewOverlayRequest | null;
  focusRequest: ReviewAnchor | null;
  issueCount: number;
  openOverlay: (
    anchor: ReviewAnchor,
    placement: ReviewOverlayRequest['placement'],
    options?: { mode?: ReviewOverlayRequest['mode'] },
  ) => void;
  closeOverlay: () => void;
  requestFocus: (anchor: ReviewAnchor) => void;
  clearFocusRequest: () => void;
  threadsFor: (anchor: ReviewAnchor) => ReviewThreads;
  addDraft: (input: { anchor: ReviewAnchor; body: string; category?: string; severity?: string }) => Promise<void>;
  updateDraft: (input: { id: string; body: string; category?: string; severity?: string }) => Promise<void>;
  removeDraft: (id: string) => Promise<void>;
  submit: (summary: string) => Promise<void>;
  confirm: (commentId: string, action: 'resolve' | 'reopen') => Promise<void>;
  clearError: () => void;
  openIssues: () => void;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export function useReviewController(options: ReviewControllerOptions): ReviewContextValue {
  const { range, rangeKey, active, onRefreshDiff, onOpenIssues } = options;
  const { t } = useTranslation();
  const [state, setState] = useState<ReviewState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [overlay, setOverlay] = useState<ReviewOverlayRequest | null>(null);
  const [focusRequest, setFocusRequest] = useState<ReviewAnchor | null>(null);
  const tokenRef = useRef<string | undefined>(undefined);
  const roundsSigRef = useRef('');
  const previousRangeRef = useRef<string | null>(null);

  const load = useCallback(
    async (refreshOnChange: boolean): Promise<void> => {
      if (!active) return;
      try {
        const next = await fetchReviewState(range, rangeKey);
        if (!next.ok) {
          setState(next);
          setError(next.error ?? t('review.loadFailed'));
          return;
        }
        tokenRef.current = next.token ?? tokenRef.current;
        setState(next);
        setError(null);
        if (next.enabled) {
          const signature = JSON.stringify(
            next.rounds.map((round) => ({
              id: round.id,
              status: round.status,
              claimedAt: round.claimed?.at,
              comments: round.comments.map((comment) => ({
                id: comment.id,
                status: comment.status,
                replies: comment.replies.length,
              })),
            })),
          );
          if (refreshOnChange && roundsSigRef.current !== '' && roundsSigRef.current !== signature) {
            onRefreshDiff?.();
          }
          roundsSigRef.current = signature;
        }
      } catch (err) {
        setError(errorMessage(err, t('review.loadFailed')));
      }
    },
    [active, range, rangeKey, t, onRefreshDiff],
  );

  useEffect(() => {
    roundsSigRef.current = '';
    if (!active) return;
    if (previousRangeRef.current !== range) {
      previousRangeRef.current = range;
      setState(null);
      setError(null);
      setOverlay(null);
    }
    void load(false);
  }, [active, range, load]);

  const enabled = state?.enabled === true;

  useEffect(() => {
    if (!active || !enabled) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void load(true);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [active, enabled, load]);

  useEffect(() => {
    if (!enabled) {
      setOverlay(null);
      setFocusRequest(null);
    }
  }, [enabled]);

  const run = useCallback(
    async <T,>(action: (token: string) => Promise<T>): Promise<T> => {
      const token = tokenRef.current;
      if (token === undefined) {
        const message = t('review.tokenMissing');
        setError(message);
        throw new Error(message);
      }
      setBusy(true);
      setError(null);
      try {
        const result = await action(token);
        await load(false);
        return result;
      } catch (err) {
        setError(errorMessage(err, t('common.unknownError')));
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [load, t],
  );

  const addDraft = useCallback(
    (input: { anchor: ReviewAnchor; body: string; category?: string; severity?: string }): Promise<void> =>
      run(async (token) => {
        await createReviewDraft(token, {
          range,
          ...(rangeKey === undefined ? {} : { rangeKey }),
          anchor: input.anchor,
          body: input.body,
          ...(input.category === undefined ? {} : { category: input.category }),
          ...(input.severity === undefined ? {} : { severity: input.severity }),
        });
      }),
    [run, range, rangeKey],
  );

  const updateDraft = useCallback(
    (input: { id: string; body: string; category?: string; severity?: string }): Promise<void> =>
      run(async (token) => {
        await updateReviewDraft(token, input);
      }),
    [run],
  );

  const removeDraft = useCallback(
    (id: string): Promise<void> =>
      run(async (token) => {
        await deleteReviewDraft(token, id);
      }),
    [run],
  );

  const submit = useCallback(
    (summary: string): Promise<void> =>
      run(async (token) => {
        await submitReviewRound(token, { range, ...(rangeKey === undefined ? {} : { rangeKey }), summary });
      }),
    [run, range, rangeKey],
  );

  const confirm = useCallback(
    (commentId: string, action: 'resolve' | 'reopen'): Promise<void> =>
      run(async (token) => {
        await confirmReviewComment(token, commentId, action);
      }),
    [run],
  );

  const openOverlay = useCallback(
    (
      anchor: ReviewAnchor,
      placement: ReviewOverlayRequest['placement'],
      openOptions?: { mode?: ReviewOverlayRequest['mode'] },
    ): void => {
      setOverlay({ anchor, placement, mode: openOptions?.mode ?? 'composer' });
    },
    [],
  );

  const closeOverlay = useCallback((): void => setOverlay(null), []);
  const requestFocus = useCallback((anchor: ReviewAnchor): void => setFocusRequest(anchor), []);
  const clearFocusRequest = useCallback((): void => setFocusRequest(null), []);
  const clearError = useCallback((): void => setError(null), []);

  const threadMap = useMemo(() => {
    const map = new Map<string, ReviewThreads>();
    if (state === null) return map;
    const bucket = (anchor: ReviewAnchor): ReviewThreads => {
      const key = reviewTargetKey(anchor);
      let entry = map.get(key);
      if (entry === undefined) {
        entry = { drafts: [], comments: [] };
        map.set(key, entry);
      }
      return entry;
    };
    for (const draft of state.drafts) bucket(draft.anchor).drafts.push(draft);
    for (const round of state.rounds) {
      for (const comment of round.comments) bucket(comment.anchor).comments.push(comment);
    }
    return map;
  }, [state]);

  const threadsFor = useCallback(
    (anchor: ReviewAnchor): ReviewThreads => threadMap.get(reviewTargetKey(anchor)) ?? EMPTY_THREADS,
    [threadMap],
  );

  const issueCount = useMemo(() => {
    if (state === null) return 0;
    const comments = state.rounds.flatMap((round) => round.comments);
    return state.drafts.length + comments.filter((comment) => comment.status !== 'resolved').length;
  }, [state]);

  const openIssues = useCallback((): void => {
    onOpenIssues?.();
  }, [onOpenIssues]);

  return useMemo<ReviewContextValue>(
    () => ({
      enabled,
      state,
      error,
      busy,
      overlay,
      focusRequest,
      issueCount,
      openOverlay,
      closeOverlay,
      requestFocus,
      clearFocusRequest,
      threadsFor,
      addDraft,
      updateDraft,
      removeDraft,
      submit,
      confirm,
      clearError,
      openIssues,
    }),
    [
      enabled,
      state,
      error,
      busy,
      overlay,
      focusRequest,
      issueCount,
      openOverlay,
      closeOverlay,
      requestFocus,
      clearFocusRequest,
      threadsFor,
      addDraft,
      updateDraft,
      removeDraft,
      submit,
      confirm,
      clearError,
      openIssues,
    ],
  );
}

export const ReviewContext = createContext<ReviewContextValue | null>(null);

export function useReview(): ReviewContextValue {
  const value = useContext(ReviewContext);
  if (value === null) throw new Error('ReviewContext is not available.');
  return value;
}

export function useOptionalReview(): ReviewContextValue | null {
  return useContext(ReviewContext);
}
