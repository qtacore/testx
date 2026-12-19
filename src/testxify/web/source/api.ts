import { isRecord } from '../format.ts';
import type { DiffResponse, RepoIndex } from '../types.ts';
import { SourceError, type DiffResult } from './types.ts';

/** The local server exposes the semantic diff API. */
export const supportsDiff = true;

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
