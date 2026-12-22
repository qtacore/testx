import { fileBase } from './format.ts';
import type { CaseData, CaseDiff, DiffDirMetaChange, DiffResponse, FieldChange, RepoIndex } from './types.ts';

export type ChangeKind = 'added' | 'modified' | 'removed' | 'formatOnly';

export const CHANGE_KINDS: readonly ChangeKind[] = ['added', 'modified', 'removed', 'formatOnly'];

export const CHANGE_KIND_CLASS: Record<ChangeKind, string> = {
  added: 'is-added',
  modified: 'is-modified',
  removed: 'is-removed',
  formatOnly: 'is-format',
};

export const CHANGE_KIND_LABEL_KEY: Record<
  ChangeKind,
  'diff.kind.added' | 'diff.kind.modified' | 'diff.kind.removed' | 'diff.kind.formatOnly'
> = {
  added: 'diff.kind.added',
  modified: 'diff.kind.modified',
  removed: 'diff.kind.removed',
  formatOnly: 'diff.kind.formatOnly',
};

export interface ChangedCase {
  key: string;
  kind: ChangeKind;
  file: string;
  id?: string;
  /** Case data rendered in the case UI: head for added/modified/format-only, base for removed cases */
  data: CaseData;
  base?: CaseData;
  head?: CaseData;
  diff?: CaseDiff;
}

export interface ChangedDirMeta {
  key: string;
  kind: ChangeKind;
  dir: string;
  file: string;
  data?: CaseData;
  base?: CaseData;
  head?: CaseData;
  fields: FieldChange[];
}

export interface DiffTreeDirectory {
  path: string;
  label: string;
  children: DiffTreeDirectory[];
  cases: ChangedCase[];
  dirMetas: ChangedDirMeta[];
  total: number;
}

export function dirMetaKey(dir: string): string {
  return `dirMeta:${dir}`;
}

export function dirSelectionKey(dir: string): string {
  return `dir:${dir}`;
}

export function parseDirSelectionKey(key: string | null | undefined): string | null {
  return key !== null && key !== undefined && key.startsWith('dir:') ? key.slice(4) : null;
}

export function dirMetaFileFor(dir: string): string {
  return dir === '' ? '.testx.yaml' : `${dir}/.testx.yaml`;
}

export function collectDirMetaChanges(payload: DiffResponse): ChangedDirMeta[] {
  return (payload.dirMetas ?? []).map((meta: DiffDirMetaChange) => ({
    key: dirMetaKey(meta.dir),
    kind: meta.kind,
    dir: meta.dir,
    file: meta.file,
    ...(meta.data === undefined ? {} : { data: meta.data }),
    ...(meta.base === undefined ? {} : { base: meta.base }),
    ...(meta.head === undefined ? {} : { head: meta.head }),
    fields: meta.fields,
  }));
}

export interface SequenceEntry {
  op: 'unchanged' | 'added' | 'removed';
  value: unknown;
  order: number;
}

function caseData(value: CaseData | undefined): CaseData {
  return value ?? {};
}

export function collectChanges(payload: DiffResponse): ChangedCase[] {
  const changes: ChangedCase[] = [];

  for (const item of payload.added ?? []) {
    const data = caseData(item.data);
    changes.push({
      key: `added:${item.file}`,
      kind: 'added',
      file: item.file,
      ...(typeof item.id === 'string' ? { id: item.id } : {}),
      data,
      head: data,
    });
  }

  for (const change of payload.modified ?? []) {
    const head = caseData(change.head);
    const base = caseData(change.base);
    changes.push({
      key: `modified:${change.file}:${typeof change.id === 'string' ? change.id : ''}`,
      kind: 'modified',
      file: change.file,
      ...(typeof change.id === 'string' ? { id: change.id } : {}),
      data: head,
      base,
      head,
      diff: change,
    });
  }

  for (const item of payload.removed ?? []) {
    const data = caseData(item.data);
    changes.push({
      key: `removed:${item.file}:${typeof item.id === 'string' ? item.id : ''}`,
      kind: 'removed',
      file: item.file,
      ...(typeof item.id === 'string' ? { id: item.id } : {}),
      data,
      base: data,
    });
  }

  for (const item of payload.formatOnly ?? []) {
    const data = caseData(item.data);
    changes.push({
      key: `formatOnly:${item.file}`,
      kind: 'formatOnly',
      file: item.file,
      ...(typeof item.id === 'string' ? { id: item.id } : {}),
      data,
      head: data,
    });
  }

  return changes;
}

export function getCaseTitle(item: ChangedCase): string {
  const title = item.data['title'];
  return typeof title === 'string' && title.trim() !== '' ? title : fileBase(item.file);
}

export function directoryLabel(path: string, index: RepoIndex | null): string {
  if (path === '') return index?.dirs?.['']?.title || index?.rootName || '';
  const title = index?.dirs?.[path]?.title;
  if (typeof title === 'string' && title !== '') return title;
  const slash = path.lastIndexOf('/');
  return slash === -1 ? path : path.slice(slash + 1);
}

export function findTreeDirectory(root: DiffTreeDirectory, path: string): DiffTreeDirectory | null {
  if (root.path === path) return root;
  for (const child of root.children) {
    const found = findTreeDirectory(child, path);
    if (found !== null) return found;
  }
  return null;
}

export function buildChangeTree(
  changes: readonly ChangedCase[],
  index: RepoIndex | null,
  dirMetas: readonly ChangedDirMeta[] = [],
): DiffTreeDirectory {
  const root: DiffTreeDirectory = {
    path: '',
    label: directoryLabel('', index),
    children: [],
    cases: [],
    dirMetas: [],
    total: 0,
  };
  const directories = new Map<string, DiffTreeDirectory>([['', root]]);

  const ensureDirectory = (path: string): DiffTreeDirectory => {
    const existing = directories.get(path);
    if (existing !== undefined) return existing;
    const slash = path.lastIndexOf('/');
    const parentPath = slash === -1 ? '' : path.slice(0, slash);
    const parent = ensureDirectory(parentPath);
    const node: DiffTreeDirectory = {
      path,
      label: directoryLabel(path, index),
      children: [],
      cases: [],
      dirMetas: [],
      total: 0,
    };
    directories.set(path, node);
    parent.children.push(node);
    return node;
  };

  for (const change of changes) {
    const slash = change.file.lastIndexOf('/');
    const dirPath = slash === -1 ? '' : change.file.slice(0, slash);
    ensureDirectory(dirPath).cases.push(change);
  }
  for (const meta of dirMetas) {
    ensureDirectory(meta.dir).dirMetas.push(meta);
  }

  const finalize = (node: DiffTreeDirectory): number => {
    node.children.sort((a, b) => a.label.localeCompare(b.label) || a.path.localeCompare(b.path));
    node.cases.sort((a, b) => a.file.localeCompare(b.file));
    node.dirMetas.sort((a, b) => a.file.localeCompare(b.file));
    node.total =
      node.cases.length + node.dirMetas.length + node.children.reduce((sum, child) => sum + finalize(child), 0);
    return node.total;
  };
  finalize(root);

  return root;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

/** Order-preserving list diff used for precondition lists, which are diffed as a whole field. */
export function diffSequence(base: readonly unknown[], head: readonly unknown[]): SequenceEntry[] {
  const n = base.length;
  const m = head.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i]![j] = valuesEqual(base[i], head[j]) ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }

  const matchedBase = new Set<number>();
  const matchedHead = new Set<number>();
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (valuesEqual(base[i], head[j])) {
      matchedBase.add(i);
      matchedHead.add(j);
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      i += 1;
    } else {
      j += 1;
    }
  }

  const entries: SequenceEntry[] = [];
  for (let hi = 0; hi < m; hi += 1) {
    entries.push({
      op: matchedHead.has(hi) ? 'unchanged' : 'added',
      value: head[hi],
      order: hi * 2,
    });
  }
  for (let bi = 0; bi < n; bi += 1) {
    if (matchedBase.has(bi)) continue;
    entries.push({ op: 'removed', value: base[bi], order: bi * 2 - 1 });
  }
  entries.sort((a, b) => a.order - b.order);
  return entries;
}
