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
  const view: View = supportsDiff && params.get('view') === 'review' ? 'review' : 'browse';
  const rawRange = params.get('range');
  const range = rawRange === null ? null : rawRange.trim() || null;
  return { view, range };
}

/** Build pathname + search + hash for a view/range, preserving unrelated query parameters. */
export function buildRouteUrl(currentHref: string, view: View, range: string): string {
  const url = new URL(currentHref, 'http://localhost');
  if (view === 'review') {
    url.searchParams.set('view', 'review');
    const trimmed = range.trim();
    if (trimmed === '') url.searchParams.delete('range');
    else url.searchParams.set('range', trimmed);
  } else {
    url.searchParams.delete('view');
    url.searchParams.delete('range');
  }
  return `${url.pathname}${url.search.replace(/%7E/gi, '~')}${url.hash}`;
}
