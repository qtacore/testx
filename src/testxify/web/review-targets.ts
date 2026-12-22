import type { useTranslation } from 'react-i18next';
import { directoryLabel, dirSelectionKey, getCaseTitle, type ChangedCase, type ChangedDirMeta } from './diff.ts';
import type { ReviewAnchor } from './types.ts';

type TFunction = ReturnType<typeof useTranslation>['t'];

function caseIdOf(item: ChangedCase): string | undefined {
  if (typeof item.id === 'string' && item.id !== '') return item.id;
  const id = item.data['id'];
  return typeof id === 'string' && id !== '' ? id : undefined;
}

function headData(item: ChangedCase) {
  if (item.head !== undefined) return item.head;
  return item.kind === 'removed' ? undefined : item.data;
}

function baseData(item: ChangedCase) {
  if (item.base !== undefined) return item.base;
  return item.kind === 'removed' ? item.data : undefined;
}

export function valueQuote(value: unknown): string {
  if (typeof value === 'string' && value !== '') return value.slice(0, 4000);
  return canonicalJson(value).slice(0, 4000);
}

function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  const encoded = JSON.stringify(value);
  return encoded === undefined ? 'null' : encoded;
}

/** Stable identity for grouping comments on the same semantic target, ignoring the frozen quote. */
export function reviewTargetKey(anchor: ReviewAnchor): string {
  if (anchor.kind === 'round') return 'round';
  if (anchor.kind === 'dir') return `dir|${anchor.dir ?? ''}|${anchor.field ?? ''}|${anchor.side ?? ''}`;
  return [
    anchor.kind,
    anchor.caseId ?? anchor.file,
    anchor.field ?? '',
    anchor.tag ?? '',
    anchor.stepIndex ?? '',
    anchor.stepField ?? '',
    anchor.side ?? '',
  ].join('|');
}

export function caseAnchorFor(item: ChangedCase): ReviewAnchor {
  const caseId = caseIdOf(item);
  const side: 'base' | 'head' = item.kind === 'removed' ? 'base' : 'head';
  return {
    kind: 'case',
    file: item.file,
    ...(caseId === undefined ? {} : { caseId }),
    side,
    quote: getCaseTitle(item),
  };
}

export function dirAnchorFor(dir: string, quote: string, side: 'base' | 'head' = 'head', field?: string): ReviewAnchor {
  const file = dir === '' ? '.testx.yaml' : `${dir}/.testx.yaml`;
  const safeQuote = quote.trim() === '' ? (dir === '' ? '(root)' : dir) : quote;
  return {
    kind: 'dir',
    file,
    dir,
    ...(field === undefined ? {} : { field }),
    side,
    quote: safeQuote,
  };
}

export function dirGroupAnchorFor(dir: string, index: Parameters<typeof directoryLabel>[1]): ReviewAnchor {
  const quote = directoryLabel(dir, index) || (dir === '' ? '(root)' : dir);
  return dirAnchorFor(dir, quote, 'head');
}

export function dirMetaGroupAnchorFor(meta: ChangedDirMeta): ReviewAnchor {
  const data = meta.head ?? meta.base ?? meta.data;
  const rawTitle = data?.['title'];
  const quote =
    typeof rawTitle === 'string' && rawTitle.trim() !== '' ? rawTitle : meta.dir === '' ? '(root)' : meta.dir;
  return dirAnchorFor(meta.dir, quote, meta.kind === 'removed' ? 'base' : 'head');
}

export function dirMetaFieldAnchorFor(meta: ChangedDirMeta, field: string): ReviewAnchor | null {
  const change = meta.fields.find((item) => item.field === field);
  let side: 'base' | 'head' = meta.kind === 'removed' ? 'base' : 'head';
  let value: unknown;
  let hasValue = false;
  if (change !== undefined) {
    if ('to' in change) {
      side = 'head';
      value = change.to;
      hasValue = true;
    } else if ('from' in change) {
      side = 'base';
      value = change.from;
      hasValue = true;
    }
  }
  if (!hasValue) {
    const data =
      side === 'base' ? (meta.base ?? (meta.kind === 'removed' ? meta.data : undefined)) : (meta.head ?? meta.data);
    if (data === undefined || !Object.hasOwn(data, field)) return null;
    value = data[field];
  }
  return dirAnchorFor(meta.dir, valueQuote(value), side, field);
}

export function fieldAnchorFor(item: ChangedCase, field: string): ReviewAnchor | null {
  const change = item.diff?.fields.find((entry) => entry.field === field);
  const caseId = caseIdOf(item);
  let side: 'base' | 'head' = item.kind === 'removed' ? 'base' : 'head';
  let value: unknown;
  let hasValue = false;
  if (change !== undefined) {
    if ('to' in change) {
      side = 'head';
      value = change.to;
      hasValue = true;
    } else if ('from' in change) {
      side = 'base';
      value = change.from;
      hasValue = true;
    }
  }
  if (!hasValue) {
    const data = side === 'base' ? baseData(item) : headData(item);
    if (data === undefined || !Object.hasOwn(data, field)) return null;
    value = data[field];
  }
  return {
    kind: 'field',
    file: item.file,
    ...(caseId === undefined ? {} : { caseId }),
    field,
    side,
    quote: valueQuote(value),
  };
}

export function tagAnchorFor(item: ChangedCase, tag: string, removed: boolean): ReviewAnchor {
  const caseId = caseIdOf(item);
  const side: 'base' | 'head' = removed || item.kind === 'removed' ? 'base' : 'head';
  return {
    kind: 'tag',
    file: item.file,
    ...(caseId === undefined ? {} : { caseId }),
    tag,
    side,
    quote: tag,
  };
}

export function stepAnchorFor(
  item: ChangedCase,
  stepIndex: number,
  step: unknown,
  side: 'base' | 'head',
): ReviewAnchor {
  const caseId = caseIdOf(item);
  return {
    kind: 'step',
    file: item.file,
    ...(caseId === undefined ? {} : { caseId }),
    stepIndex,
    side,
    quote: valueQuote(step),
  };
}

export function stepFieldAnchorFor(
  item: ChangedCase,
  stepIndex: number,
  step: unknown,
  stepField: string,
  side: 'base' | 'head',
): ReviewAnchor {
  const caseId = caseIdOf(item);
  return {
    kind: 'step',
    file: item.file,
    ...(caseId === undefined ? {} : { caseId }),
    stepIndex,
    stepField,
    side,
    quote: valueQuote(step),
  };
}

export type AnchorOwner =
  | { type: 'case'; key: string }
  | { type: 'dirMeta'; key: string }
  | { type: 'directory'; key: string; dir: string }
  | { type: 'round' }
  | { type: 'none' };

/** Resolve which diff entry an anchor belongs to, for navigation and grouping. */
export function anchorOwner(
  anchor: ReviewAnchor,
  changes: readonly ChangedCase[],
  dirMetas: readonly ChangedDirMeta[],
): AnchorOwner {
  if (anchor.kind === 'round') return { type: 'round' };
  if (anchor.kind === 'dir') {
    const dir = anchor.dir ?? '';
    const meta = dirMetas.find((item) => item.dir === dir || item.file === anchor.file);
    if (meta !== undefined) return { type: 'dirMeta', key: meta.key };
    return { type: 'directory', key: dirSelectionKey(dir), dir };
  }
  const change = changes.find((item) => {
    if (anchor.caseId !== undefined && caseIdOf(item) === anchor.caseId) return true;
    if (item.file === anchor.file) return true;
    return item.diff?.fromFile === anchor.file;
  });
  if (change !== undefined) return { type: 'case', key: change.key };
  return { type: 'none' };
}

export function anchorLabel(anchor: ReviewAnchor, t: TFunction): string {
  switch (anchor.kind) {
    case 'round':
      return t('review.target.round');
    case 'case':
      return t('review.target.case');
    case 'field':
      return t('review.target.field', { field: anchor.field ?? '?' });
    case 'tag':
      return t('review.target.tag', { tag: anchor.tag ?? '?' });
    case 'step': {
      const index = (anchor.stepIndex ?? 0) + 1;
      if (anchor.stepField === undefined) return t('review.target.step', { index });
      return t('review.target.stepField', { index, field: anchor.stepField });
    }
    case 'dir': {
      const dir = anchor.dir === undefined || anchor.dir === '' ? t('review.target.root') : anchor.dir;
      if (anchor.field === undefined) return t('review.target.directory', { dir });
      return t('review.target.directoryField', { dir, field: anchor.field });
    }
    default:
      return anchor.file;
  }
}
