/**
 * Semantic diff for TestX cases.
 *
 * Pure functions: takes parsed case versions and produces stable,
 * machine-readable differences. Formatting-only changes are never reported
 * as semantic changes; callers can classify them separately by comparing
 * the raw sources.
 */

import { isDeepStrictEqual } from 'node:util';

export interface CaseVersion {
  /** POSIX path relative to the repository root */
  file: string;
  source: string;
  data: Record<string, unknown>;
}

export interface FieldChange {
  field: string;
  from?: unknown;
  to?: unknown;
}

export interface TagDiff {
  added: string[];
  removed: string[];
}

export type StepChange =
  | { op: 'added'; index: number; step: unknown }
  | { op: 'removed'; index: number; step: unknown }
  | { op: 'modified'; index: number; from: unknown; to: unknown; fields: FieldChange[] }
  | { op: 'reordered'; fromIndex: number; toIndex: number };

export interface CaseDiff {
  id?: string;
  /** Head file path; for removed cases this is the base path */
  file: string;
  /** Present when the case id exists in a different file path on the base side */
  fromFile?: string;
  fields: FieldChange[];
  tags: TagDiff;
  steps: StepChange[];
}

export interface CaseRef {
  id?: string;
  file: string;
}

export interface DirMetaVersion {
  /** POSIX path of the `.testx.yaml` file relative to the repository root */
  file: string;
  /** POSIX directory path containing the metadata file; '' for the repository root */
  dir: string;
  source: string;
  data: Record<string, unknown>;
}

export interface DirMetaDiff {
  dir: string;
  file: string;
  kind: 'added' | 'removed' | 'modified' | 'formatOnly';
  fields: FieldChange[];
}

export interface RepoDiff {
  added: CaseRef[];
  removed: CaseRef[];
  modified: CaseDiff[];
  formatOnly: CaseRef[];
  dirMetas: DirMetaDiff[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function idOf(data: Record<string, unknown>): string | undefined {
  const id = data['id'];
  return typeof id === 'string' ? id : undefined;
}

function caseRef(version: CaseVersion): CaseRef {
  const id = idOf(version.data);
  return id === undefined ? { file: version.file } : { id, file: version.file };
}

function fieldChanges(
  base: Record<string, unknown>,
  head: Record<string, unknown>,
  exclude: ReadonlySet<string>,
): FieldChange[] {
  const keys = [...new Set([...Object.keys(base), ...Object.keys(head)])].sort();
  const changes: FieldChange[] = [];

  for (const field of keys) {
    if (exclude.has(field)) continue;
    const from = base[field];
    const to = head[field];
    if (isDeepStrictEqual(from, to)) continue;

    const change: FieldChange = { field };
    if (Object.hasOwn(base, field)) change.from = from;
    if (Object.hasOwn(head, field)) change.to = to;
    changes.push(change);
  }

  return changes;
}

function stringArray(value: unknown): string[] | undefined {
  if (value === undefined) return [];
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value as string[];
  return undefined;
}

function diffTags(base: unknown, head: unknown): TagDiff | undefined {
  const baseTags = stringArray(base);
  const headTags = stringArray(head);
  if (baseTags === undefined || headTags === undefined) return undefined;

  const baseSet = new Set(baseTags);
  const headSet = new Set(headTags);
  const added = [...headSet].filter((tag) => !baseSet.has(tag)).sort((a, b) => a.localeCompare(b));
  const removed = [...baseSet].filter((tag) => !headSet.has(tag)).sort((a, b) => a.localeCompare(b));
  return { added, removed };
}

function stepFieldChanges(base: unknown, head: unknown): FieldChange[] {
  const empty = new Set<string>();
  if (isRecord(base) && isRecord(head)) return fieldChanges(base, head, empty);

  const change: FieldChange = { field: '' };
  change.from = base;
  change.to = head;
  return [change];
}

function diffSteps(base: readonly unknown[], head: readonly unknown[]): StepChange[] {
  const n = base.length;
  const m = head.length;

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i]![j] = isDeepStrictEqual(base[i], head[j])
        ? dp[i + 1]![j + 1]! + 1
        : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }

  const matchedBase = new Set<number>();
  const matchedHead = new Set<number>();
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (isDeepStrictEqual(base[i], head[j])) {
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

  const movedBase = new Set<number>();
  const movedHead = new Set<number>();
  const changes: StepChange[] = [];

  for (let bi = 0; bi < n; bi += 1) {
    if (matchedBase.has(bi)) continue;
    for (let hj = 0; hj < m; hj += 1) {
      if (matchedHead.has(hj) || movedHead.has(hj)) continue;
      if (isDeepStrictEqual(base[bi], head[hj])) {
        movedBase.add(bi);
        movedHead.add(hj);
        changes.push({ op: 'reordered', fromIndex: bi, toIndex: hj });
        break;
      }
    }
  }

  const remainingBase = [...Array.from({ length: n }, (_, index) => index)].filter(
    (index) => !matchedBase.has(index) && !movedBase.has(index),
  );
  const remainingHead = [...Array.from({ length: m }, (_, index) => index)].filter(
    (index) => !matchedHead.has(index) && !movedHead.has(index),
  );

  const paired = Math.min(remainingBase.length, remainingHead.length);
  for (let k = 0; k < paired; k += 1) {
    const bi = remainingBase[k]!;
    const hj = remainingHead[k]!;
    changes.push({
      op: 'modified',
      index: hj,
      from: base[bi],
      to: head[hj],
      fields: stepFieldChanges(base[bi], head[hj]),
    });
  }
  for (let k = paired; k < remainingBase.length; k += 1) {
    const bi = remainingBase[k]!;
    changes.push({ op: 'removed', index: bi, step: base[bi] });
  }
  for (let k = paired; k < remainingHead.length; k += 1) {
    const hj = remainingHead[k]!;
    changes.push({ op: 'added', index: hj, step: head[hj] });
  }

  const positionOf = (change: StepChange): number => (change.op === 'reordered' ? change.toIndex : change.index);
  changes.sort((a, b) => positionOf(a) - positionOf(b) || a.op.localeCompare(b.op));
  return changes;
}

export function diffCaseVersions(base: CaseVersion, head: CaseVersion): CaseDiff {
  const excluded = new Set(['steps', 'tags']);
  const fields = fieldChanges(base.data, head.data, excluded);
  const id = idOf(head.data);

  let tags: TagDiff = { added: [], removed: [] };
  const baseTags = base.data['tags'];
  const headTags = head.data['tags'];
  const tagDiff = diffTags(baseTags, headTags);
  if (tagDiff !== undefined) {
    tags = tagDiff;
  } else if (!isDeepStrictEqual(baseTags, headTags)) {
    const change: FieldChange = { field: 'tags' };
    if (Object.hasOwn(base.data, 'tags')) change.from = baseTags;
    if (Object.hasOwn(head.data, 'tags')) change.to = headTags;
    fields.push(change);
    fields.sort((a, b) => a.field.localeCompare(b.field));
  }

  let steps: StepChange[] = [];
  const baseSteps = base.data['steps'];
  const headSteps = head.data['steps'];
  if (Array.isArray(baseSteps) && Array.isArray(headSteps)) {
    steps = diffSteps(baseSteps, headSteps);
  } else if (!isDeepStrictEqual(baseSteps, headSteps)) {
    const change: FieldChange = { field: 'steps' };
    if (Object.hasOwn(base.data, 'steps')) change.from = baseSteps;
    if (Object.hasOwn(head.data, 'steps')) change.to = headSteps;
    fields.push(change);
    fields.sort((a, b) => a.field.localeCompare(b.field));
  }

  const diff: CaseDiff = {
    ...(id === undefined ? {} : { id }),
    file: head.file,
    ...(base.file === head.file ? {} : { fromFile: base.file }),
    fields,
    tags,
    steps,
  };
  return diff;
}

export function hasSemanticChanges(diff: CaseDiff): boolean {
  return diff.fields.length > 0 || diff.tags.added.length > 0 || diff.tags.removed.length > 0 || diff.steps.length > 0;
}

export function diffDirMetaVersions(base: DirMetaVersion, head: DirMetaVersion): FieldChange[] {
  return fieldChanges(base.data, head.data, new Set());
}

export function diffDirMetas(
  base: ReadonlyMap<string, DirMetaVersion>,
  head: ReadonlyMap<string, DirMetaVersion>,
): DirMetaDiff[] {
  const result: DirMetaDiff[] = [];
  const keys = [...new Set([...base.keys(), ...head.keys()])].sort();
  for (const key of keys) {
    const baseVersion = base.get(key);
    const headVersion = head.get(key);
    if (baseVersion === undefined && headVersion !== undefined) {
      result.push({ dir: headVersion.dir, file: headVersion.file, kind: 'added', fields: [] });
      continue;
    }
    if (headVersion === undefined && baseVersion !== undefined) {
      result.push({ dir: baseVersion.dir, file: baseVersion.file, kind: 'removed', fields: [] });
      continue;
    }
    if (baseVersion === undefined || headVersion === undefined) continue;
    const fields = diffDirMetaVersions(baseVersion, headVersion);
    if (fields.length > 0) {
      result.push({ dir: headVersion.dir, file: headVersion.file, kind: 'modified', fields });
    } else if (baseVersion.source !== headVersion.source) {
      result.push({ dir: headVersion.dir, file: headVersion.file, kind: 'formatOnly', fields: [] });
    }
  }
  result.sort((a, b) => a.dir.localeCompare(b.dir) || a.file.localeCompare(b.file));
  return result;
}

export function diffRepos(
  base: ReadonlyMap<string, CaseVersion>,
  head: ReadonlyMap<string, CaseVersion>,
  baseDirMetas: ReadonlyMap<string, DirMetaVersion> = new Map(),
  headDirMetas: ReadonlyMap<string, DirMetaVersion> = new Map(),
): RepoDiff {
  const added: CaseRef[] = [];
  const removed: CaseRef[] = [];
  const modified: CaseDiff[] = [];
  const formatOnly: CaseRef[] = [];

  const keys = [...new Set([...base.keys(), ...head.keys()])].sort();
  for (const key of keys) {
    const baseVersion = base.get(key);
    const headVersion = head.get(key);

    if (baseVersion === undefined && headVersion !== undefined) {
      added.push(caseRef(headVersion));
      continue;
    }
    if (headVersion === undefined && baseVersion !== undefined) {
      removed.push(caseRef(baseVersion));
      continue;
    }
    if (baseVersion === undefined || headVersion === undefined) continue;

    const diff = diffCaseVersions(baseVersion, headVersion);
    if (hasSemanticChanges(diff) || baseVersion.file !== headVersion.file) {
      modified.push(diff);
    } else if (baseVersion.source !== headVersion.source) {
      formatOnly.push(caseRef(headVersion));
    }
  }

  const byFile = (a: { file: string; id?: string }, b: { file: string; id?: string }): number =>
    a.file.localeCompare(b.file) || (a.id ?? '').localeCompare(b.id ?? '');
  added.sort(byFile);
  removed.sort(byFile);
  modified.sort(byFile);
  formatOnly.sort(byFile);

  return { added, removed, modified, formatOnly, dirMetas: diffDirMetas(baseDirMetas, headDirMetas) };
}
