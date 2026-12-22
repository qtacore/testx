import { isRecord } from '../format.ts';
import type {
  DiffResponse,
  RepoIndex,
  ReviewAnchor,
  ReviewComment,
  ReviewDraft,
  ReviewRound,
  ReviewState,
} from '../types.ts';
import { SourceError, type DiffResult } from './types.ts';

/** The local server exposes the semantic diff API. */
export const supportsDiff = true;

/** The served UI can use diff review comments when the server runs with --review. */
export const supportsReview = true;

export async function fetchIndex(): Promise<RepoIndex> {
  const res = await fetch('/api/index');
  if (!res.ok) throw new SourceError(res.status, null);
  return (await res.json()) as RepoIndex;
}

export async function fetchCaseText(file: string): Promise<string> {
  const res = await fetch(`/api/file?path=${encodeURIComponent(file)}`);
  if (!res.ok) {
    let message: string | null = null;
    try {
      const payload: unknown = await res.json();
      if (isRecord(payload) && typeof payload['error'] === 'string') message = payload['error'];
    } catch {
      // Keep the HTTP status message.
    }
    throw new SourceError(res.status, message);
  }
  return res.text();
}

export async function fetchDiff(range: string): Promise<DiffResult> {
  const res = await fetch(`/api/diff?range=${encodeURIComponent(range)}`);
  const payload = (await res.json().catch(() => null)) as DiffResponse | null;
  return { status: res.status, payload };
}

export async function fetchReviewState(range: string, rangeKey?: string): Promise<ReviewState> {
  const params = new URLSearchParams();
  if (range !== '') params.set('range', range);
  if (rangeKey !== undefined && rangeKey !== '') params.set('rangeKey', rangeKey);
  const query = params.toString();
  const res = await fetch(`/api/review/state${query === '' ? '' : `?${query}`}`, { cache: 'no-store' });
  const payload = (await res.json().catch(() => null)) as ReviewState | null;
  if (!res.ok || payload === null) {
    return {
      ok: false,
      enabled: false,
      drafts: [],
      rounds: [],
      ...(payload?.error === undefined ? {} : { error: payload.error }),
      ...(payload?.code === undefined ? {} : { code: payload.code }),
    };
  }
  return payload;
}

async function postReview<T extends { ok: boolean; error?: string; code?: string }>(
  path: string,
  token: string,
  body: unknown,
): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-testx-review-token': token },
    body: JSON.stringify(body),
  });
  const payload = (await res.json().catch(() => null)) as T | null;
  if (!res.ok || payload === null || payload.ok === false) {
    throw new Error(payload?.error ?? `HTTP ${res.status}`);
  }
  return payload;
}

export interface ReviewDraftInput {
  range: string;
  rangeKey?: string;
  anchor: ReviewAnchor;
  body: string;
  category?: string;
  severity?: string;
}

export async function createReviewDraft(token: string, input: ReviewDraftInput): Promise<ReviewDraft> {
  const payload = await postReview<{ ok: boolean; draft: ReviewDraft }>('/api/review/drafts', token, input);
  return payload.draft;
}

export async function updateReviewDraft(
  token: string,
  input: { id: string; body: string; category?: string; severity?: string },
): Promise<ReviewDraft> {
  const payload = await postReview<{ ok: boolean; draft: ReviewDraft }>('/api/review/drafts/update', token, input);
  return payload.draft;
}

export async function deleteReviewDraft(token: string, id: string): Promise<void> {
  await postReview<{ ok: boolean }>('/api/review/drafts/delete', token, { id });
}

export interface SubmitReviewRoundInput {
  range: string;
  rangeKey?: string;
  summary: string;
}

export async function submitReviewRound(token: string, input: SubmitReviewRoundInput): Promise<ReviewRound> {
  const payload = await postReview<{ ok: boolean; round: ReviewRound }>('/api/review/submit', token, input);
  return payload.round;
}

export async function confirmReviewComment(
  token: string,
  commentId: string,
  action: 'resolve' | 'reopen',
): Promise<{ round: ReviewRound; comment: ReviewComment }> {
  const payload = await postReview<{ ok: boolean; round: ReviewRound; comment: ReviewComment }>(
    '/api/review/confirm',
    token,
    { commentId, action },
  );
  return { round: payload.round, comment: payload.comment };
}
