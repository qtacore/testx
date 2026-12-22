import type { View } from './types.ts';

export const DEFAULT_DIFF_RANGE = 'HEAD..WORKTREE';

export interface RouteParams {
  view: View;
  /** Trimmed `range` query value, or null when absent or blank */
  range: string | null;
}

/** Read the view and diff range encoded in a URL query string. */
export function readRoute(search: string, supportsDiff: boolean): RouteParams {
  const params = new URLSearchParams(search);
  const rawView = params.get('view');
  const view: View = supportsDiff && (rawView === 'review' || rawView === 'issues') ? rawView : 'browse';
  const rawRange = params.get('range');
  const range = rawRange === null ? null : rawRange.trim() || null;
  return { view, range };
}

/** Build pathname + search + hash for a view/range, preserving unrelated query parameters. */
export function buildRouteUrl(currentHref: string, view: View, range: string): string {
  const url = new URL(currentHref, 'http://localhost');
  if (view === 'browse') {
    url.searchParams.delete('view');
    url.searchParams.delete('range');
  } else {
    url.searchParams.set('view', view);
    const trimmed = range.trim();
    if (trimmed === '') url.searchParams.delete('range');
    else url.searchParams.set('range', trimmed);
  }
  return `${url.pathname}${url.search.replace(/%7E/gi, '~')}${url.hash}`;
}
