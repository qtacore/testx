import i18n from './i18n.ts';
import type { CaseEntry, Filters, IndexedDirectory, RepoIndex } from './types.ts';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function fileBase(file: string): string {
  return file
    .split('/')
    .pop()!
    .replace(/\.testx\.yaml$/, '');
}

export function dirLabel(path: string, rootName?: string): string {
  if (path === '') return rootName ?? '';
  return path.split('/').pop() ?? path;
}

export function formatUnknown(value: unknown): string {
  if (value === undefined) return i18n.t('common.absent');
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function formatInlineValue(value: unknown): string {
  if (value === undefined) return i18n.t('common.absent');
  if (typeof value === 'string') return JSON.stringify(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function collectCaseFiles(index: RepoIndex | null): string[] {
  if (!index) return [];
  const files: string[] = [];
  for (const path of Object.keys(index.dirs ?? {}).sort()) {
    const dir: IndexedDirectory | undefined = index.dirs[path];
    if (!dir) continue;
    for (const file of dir.cases ?? []) files.push(file);
  }
  return [...new Set(files)];
}

export function isSettled(entry: CaseEntry | undefined): boolean {
  return entry !== undefined && (entry.status === 'loaded' || entry.status === 'error');
}

export function hasActiveFilters(filters: Filters): boolean {
  return filters.search.trim() !== '' || filters.tag !== '' || filters.priority !== '' || filters.status !== '';
}

export function caseMatches(file: string, entry: CaseEntry | undefined, filters: Filters, filtering: boolean): boolean {
  if (!filtering) return true;
  if (!entry || entry.status !== 'loaded') return false;
  const data = entry.data ?? {};

  if (filters.status !== '' && data['status'] !== filters.status) return false;
  if (filters.priority !== '' && data['priority'] !== filters.priority) return false;
  const tags = Array.isArray(data['tags']) ? (data['tags'] as unknown[]) : [];
  if (filters.tag !== '' && !tags.includes(filters.tag)) return false;
  if (filters.search.trim() !== '') {
    const search = filters.search.trim().toLowerCase();
    const haystack = [data['title'], data['id'], data['owner'], file, ...tags]
      .filter((value): value is string => typeof value === 'string')
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(search)) return false;
  }
  return true;
}

export function stepSummary(step: unknown): string {
  if (isRecord(step) && typeof step['action'] === 'string') return step['action'];
  return formatInlineValue(step);
}

export function collectTags(entries: Record<string, CaseEntry>, currentTag: string): string[] {
  const tags = new Set<string>();
  for (const entry of Object.values(entries)) {
    if (entry.status !== 'loaded' || !entry.data || !Array.isArray(entry.data['tags'])) continue;
    for (const tag of entry.data['tags'] as unknown[]) {
      if (typeof tag === 'string') tags.add(tag);
    }
  }
  const list = [...tags].sort();
  if (currentTag !== '' && !tags.has(currentTag)) {
    list.push(currentTag);
    list.sort();
  }
  return list;
}
