/**
 * Three-way field-level merge for TestX cases.
 *
 * Pure functions: takes the base / ours / theirs case sources, merges them
 * using canonical semantics, and returns canonically formatted text plus
 * structured conflicts. Merge rules:
 * - Scalar/object fields merge per key; both sides changing the same field
 *   differently is a conflict.
 * - `tags` merges as a three-way set (additions from either side are kept,
 *   removals are kept unless the other side kept the tag).
 * - `steps` merges by position; both sides editing different fields of the
 *   same step merge cleanly, while conflicting edits, insertions, or deletions
 *   at the same position are conflicts.
 * - Formatting-only differences never conflict.
 */

import { isDeepStrictEqual } from 'node:util';
import { stringify } from 'yaml';
import type { Diagnostic } from '../core/diagnostics.ts';
import { formatSource } from '../core/format.ts';
import { escapePointer, parseProfile } from '../core/profile.ts';

const STRINGIFY_OPTIONS = {
  indent: 2,
  lineWidth: 0,
  blockQuote: true,
} as const;

const EMPTY_EXCLUDE: ReadonlySet<string> = new Set();

export interface MergeConflict {
  caseId?: string;
  /** JSON Pointer to the conflicting location, e.g. /title or /steps/1/action */
  path: string;
  stepIndex?: number;
  field?: string;
  base?: unknown;
  ours?: unknown;
  theirs?: unknown;
}

export interface MergeResult {
  text: string;
  clean: boolean;
  conflicts: MergeConflict[];
  diagnostics: Diagnostic[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function keysOf(...records: Record<string, unknown>[]): string[] {
  const keys = new Set<string>();
  for (const record of records) for (const key of Object.keys(record)) keys.add(key);
  return [...keys].sort();
}

function mergeRecordFields(
  base: Record<string, unknown>,
  ours: Record<string, unknown>,
  theirs: Record<string, unknown>,
  prefix: string,
  caseId: string | undefined,
  conflicts: MergeConflict[],
  stepIndex?: number,
  exclude: ReadonlySet<string> = EMPTY_EXCLUDE,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const key of keysOf(base, ours, theirs)) {
    if (exclude.has(key)) continue;

    const hasBase = Object.hasOwn(base, key);
    const hasOurs = Object.hasOwn(ours, key);
    const hasTheirs = Object.hasOwn(theirs, key);
    const baseValue = hasBase ? base[key] : undefined;
    const oursValue = hasOurs ? ours[key] : undefined;
    const theirsValue = hasTheirs ? theirs[key] : undefined;

    if (isDeepStrictEqual(oursValue, theirsValue)) {
      if (hasOurs || hasTheirs) result[key] = oursValue;
      continue;
    }
    if (isDeepStrictEqual(oursValue, baseValue)) {
      if (hasTheirs) result[key] = theirsValue;
      continue;
    }
    if (isDeepStrictEqual(theirsValue, baseValue)) {
      if (hasOurs) result[key] = oursValue;
      continue;
    }

    const conflict: MergeConflict = {
      path: `${prefix}/${escapePointer(key)}`,
      field: key,
      base: baseValue,
      ours: oursValue,
      theirs: theirsValue,
    };
    if (caseId !== undefined) conflict.caseId = caseId;
    if (stepIndex !== undefined) conflict.stepIndex = stepIndex;
    conflicts.push(conflict);

    if (hasOurs) result[key] = oursValue;
    else if (hasTheirs) result[key] = theirsValue;
  }

  return result;
}

function mergeTags(baseValue: unknown, oursValue: unknown, theirsValue: unknown): { valid: boolean; tags?: string[] } {
  const values = [baseValue, oursValue, theirsValue];
  const valid = values.every((value) => value === undefined || isStringArray(value));
  if (!valid) return { valid: false };

  const base = new Set(isStringArray(baseValue) ? baseValue : []);
  const ours = new Set(isStringArray(oursValue) ? oursValue : []);
  const theirs = new Set(isStringArray(theirsValue) ? theirsValue : []);
  const merged = new Set<string>();

  for (const tag of base) {
    if (ours.has(tag) && theirs.has(tag)) merged.add(tag);
  }
  for (const tag of ours) {
    if (!base.has(tag)) merged.add(tag);
  }
  for (const tag of theirs) {
    if (!base.has(tag)) merged.add(tag);
  }

  const tags = [...merged].sort((a, b) => a.localeCompare(b));
  const explicitlyPresent = isStringArray(oursValue) || isStringArray(theirsValue);
  if (tags.length > 0 || explicitlyPresent) return { valid: true, tags };
  return { valid: true };
}

function mergeSteps(
  baseValue: unknown,
  oursValue: unknown,
  theirsValue: unknown,
  caseId: string | undefined,
  conflicts: MergeConflict[],
): { valid: boolean; steps?: unknown[] } {
  const values = [baseValue, oursValue, theirsValue];
  const valid = values.every((value) => value === undefined || Array.isArray(value));
  if (!valid) return { valid: false };

  const anyPresent = values.some((value) => value !== undefined);
  if (!anyPresent) return { valid: true };

  const baseSteps = Array.isArray(baseValue) ? baseValue : [];
  const oursSteps = Array.isArray(oursValue) ? oursValue : [];
  const theirsSteps = Array.isArray(theirsValue) ? theirsValue : [];
  const length = Math.max(baseSteps.length, oursSteps.length, theirsSteps.length);
  const merged: unknown[] = [];

  for (let index = 0; index < length; index += 1) {
    const hasBase = index < baseSteps.length;
    const hasOurs = index < oursSteps.length;
    const hasTheirs = index < theirsSteps.length;
    const base = hasBase ? baseSteps[index] : undefined;
    const ours = hasOurs ? oursSteps[index] : undefined;
    const theirs = hasTheirs ? theirsSteps[index] : undefined;

    if (isDeepStrictEqual(ours, theirs)) {
      if ((hasOurs || hasTheirs) && ours !== undefined) merged.push(ours);
      continue;
    }
    if (isDeepStrictEqual(ours, base)) {
      if (hasTheirs && theirs !== undefined) merged.push(theirs);
      continue;
    }
    if (isDeepStrictEqual(theirs, base)) {
      if (hasOurs && ours !== undefined) merged.push(ours);
      continue;
    }

    if (hasBase && hasOurs && hasTheirs && isRecord(base) && isRecord(ours) && isRecord(theirs)) {
      merged.push(mergeRecordFields(base, ours, theirs, `/steps/${index}`, caseId, conflicts, index));
      continue;
    }

    const conflict: MergeConflict = {
      path: `/steps/${index}`,
      stepIndex: index,
      base,
      ours,
      theirs,
    };
    if (caseId !== undefined) conflict.caseId = caseId;
    conflicts.push(conflict);

    const chosen = hasOurs ? ours : theirs;
    if (chosen !== undefined) merged.push(chosen);
  }

  return { valid: true, steps: merged };
}

export function mergeCase(baseSource: string, oursSource: string, theirsSource: string, file: string): MergeResult {
  const baseParse = parseProfile(baseSource, file);
  const oursParse = parseProfile(oursSource, file);
  const theirsParse = parseProfile(theirsSource, file);
  const diagnostics = [...baseParse.diagnostics, ...oursParse.diagnostics, ...theirsParse.diagnostics];

  if (
    diagnostics.some((diagnostic) => diagnostic.severity === 'error') ||
    !isRecord(baseParse.data) ||
    !isRecord(oursParse.data) ||
    !isRecord(theirsParse.data)
  ) {
    return { text: oursSource, clean: false, conflicts: [], diagnostics };
  }

  const baseData = baseParse.data;
  const oursData = oursParse.data;
  const theirsData = theirsParse.data;
  const caseId =
    typeof oursData['id'] === 'string'
      ? oursData['id']
      : typeof theirsData['id'] === 'string'
        ? theirsData['id']
        : typeof baseData['id'] === 'string'
          ? baseData['id']
          : undefined;

  const conflicts: MergeConflict[] = [];
  const merged: Record<string, unknown> = {};

  const fields = mergeRecordFields(
    baseData,
    oursData,
    theirsData,
    '',
    caseId,
    conflicts,
    undefined,
    new Set(['steps', 'tags']),
  );
  Object.assign(merged, fields);

  const tagResult = mergeTags(baseData['tags'], oursData['tags'], theirsData['tags']);
  if (tagResult.valid) {
    if (tagResult.tags !== undefined) merged['tags'] = tagResult.tags;
  } else if (!isDeepStrictEqual(oursData['tags'], theirsData['tags'])) {
    const conflict: MergeConflict = {
      path: '/tags',
      field: 'tags',
      base: baseData['tags'],
      ours: oursData['tags'],
      theirs: theirsData['tags'],
    };
    if (caseId !== undefined) conflict.caseId = caseId;
    conflicts.push(conflict);
    if (Object.hasOwn(oursData, 'tags')) merged['tags'] = oursData['tags'];
  }

  const stepResult = mergeSteps(baseData['steps'], oursData['steps'], theirsData['steps'], caseId, conflicts);
  if (stepResult.valid) {
    if (stepResult.steps !== undefined) merged['steps'] = stepResult.steps;
  } else if (!isDeepStrictEqual(oursData['steps'], theirsData['steps'])) {
    const conflict: MergeConflict = {
      path: '/steps',
      field: 'steps',
      base: baseData['steps'],
      ours: oursData['steps'],
      theirs: theirsData['steps'],
    };
    if (caseId !== undefined) conflict.caseId = caseId;
    conflicts.push(conflict);
    if (Object.hasOwn(oursData, 'steps')) merged['steps'] = oursData['steps'];
  }

  const raw = stringify(merged, STRINGIFY_OPTIONS);
  const formatted = formatSource(raw, file);
  if (formatted.diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    return {
      text: oursSource,
      clean: false,
      conflicts,
      diagnostics: [...diagnostics, ...formatted.diagnostics],
    };
  }

  return {
    text: formatted.text,
    clean: conflicts.length === 0 && diagnostics.length === 0,
    conflicts,
    diagnostics,
  };
}
