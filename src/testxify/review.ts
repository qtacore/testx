/**
 * Local review store for human-agent diff review.
 *
 * Comments are created as drafts in the testxify Review view and submitted as
 * immutable rounds. Agents claim submitted rounds through `testx review`,
 * reply per comment, and humans confirm resolution or reopen a comment in the
 * UI. Everything lives as plain schema-versioned JSON inside the repository's
 * Git directory, so review state never pollutes Git and needs no database.
 *
 * Layout under `<git-dir>/testx/reviews/`:
 *
 * - `state.json`: pointer-only index of range and round directories.
 * - `ranges/<baseSnapshot>..<headSnapshot>/range.json`: range metadata and editable drafts.
 * - `ranges/<baseSnapshot>..<headSnapshot>/changes/<file>.json`: range-level frozen change snapshots.
 * - `ranges/<baseSnapshot>..<headSnapshot>/rounds/<round-id>/round.json`: round metadata and comments.
 *
 * Range directory keys are content-addressed: both sides use `snap-v1-<sha256>`
 * computed from the raw bytes of all case files (`*.testx.yaml`) and directory
 * metadata (`.testx.yaml`) at that revision. The index or working tree token is
 * never part of the key, so `HEAD..WORKTREE` keeps the same key after
 * `git add` or after committing, while changing any review content yields a new
 * key. The store is written with an advisory lock and atomic renames.
 */

import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  watch,
  writeFileSync,
} from 'node:fs';
import type { FSWatcher } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { Code } from '../core/diagnostics.ts';
import { getValidator, toViolations, type SchemaName } from '../core/schema.ts';
import { diffRepos } from '../diff/diff.ts';
import {
  INDEX_REV,
  loadCaseVersionsAtRev,
  loadDirMetaVersionsAtRev,
  parseRange,
  resolveRange,
  snapshotIdAtRev,
  WORKTREE_REV,
} from '../repo/git.ts';

export const REVIEW_STORE_SCHEMA = 'testx/review-store@1';
export const REVIEW_RANGE_SCHEMA = 'testx/review-range@1';
export const REVIEW_ROUND_SCHEMA = 'testx/review-round@1';
export const REVIEW_CHANGE_SCHEMA = 'testx/review-change@1';
export const REVIEW_FEEDBACK_SCHEMA = 'testx/review-feedback@1';

export const REVIEW_CATEGORIES = ['coverage', 'expectation', 'step', 'style', 'question', 'other'] as const;
export const REVIEW_SEVERITIES = ['low', 'medium', 'high'] as const;
export const REVIEW_OUTCOMES = ['addressed', 'needs-info', 'declined'] as const;
export const REVIEW_ANCHOR_STATUSES = ['valid', 'changed', 'relocated', 'outdated'] as const;

export type ReviewAnchorKind = 'case' | 'field' | 'tag' | 'step' | 'dir' | 'round';
export type ReviewSide = 'base' | 'head';
export type ReviewAnchorStatus = (typeof REVIEW_ANCHOR_STATUSES)[number];
export type ReviewReplyOutcome = (typeof REVIEW_OUTCOMES)[number];
export type ReviewCommentStatus = 'submitted' | 'replied' | 'resolved' | 'reopened';
export type ReviewRoundStatus = 'submitted' | 'claimed' | 'replied' | 'closed';

export interface ReviewAnchor {
  kind: ReviewAnchorKind;
  /** Repository-relative case or directory metadata file; empty for round-level remarks */
  file: string;
  /** Repository-relative directory path for directory anchors; '' for the repository root */
  dir?: string;
  caseId?: string;
  field?: string;
  tag?: string;
  stepIndex?: number;
  stepField?: string;
  side?: ReviewSide;
  quote?: string;
}

export interface ReviewDraft {
  id: string;
  range: string;
  /** Content-addressed snapshot range this draft belongs to */
  rangeKey: string;
  author: string;
  createdAt: string;
  updatedAt: string;
  body: string;
  category?: string;
  severity?: string;
  anchor: ReviewAnchor;
}

export interface ReviewReply {
  id: string;
  author: string;
  createdAt: string;
  outcome: ReviewReplyOutcome;
  summary: string;
  changedFiles: string[];
  changedCases: string[];
}

export interface ReviewComment {
  id: string;
  range: string;
  author: string;
  createdAt: string;
  body: string;
  category?: string;
  severity?: string;
  anchor: ReviewAnchor;
  anchorStatus: ReviewAnchorStatus;
  status: ReviewCommentStatus;
  replies: ReviewReply[];
  resolvedAt?: string;
  reopenedAt?: string;
}

export interface ReviewChangeSnapshot {
  kind: 'added' | 'modified' | 'removed' | 'formatOnly';
  file: string;
  id?: string;
  fromFile?: string;
  base?: unknown;
  head?: unknown;
}

export interface ReviewChangeRef {
  kind: ReviewChangeSnapshot['kind'];
  file: string;
  id?: string;
  path: string;
}

export interface ReviewRoundClaim {
  by: string;
  at: string;
  leaseUntil: string;
}

export interface ReviewRound {
  id: string;
  schema: typeof REVIEW_ROUND_SCHEMA;
  range: string;
  rangeKey: string;
  baseSnapshot: string;
  headSnapshot: string;
  baseRevision: string;
  headRevision: string;
  summary: string;
  createdAt: string;
  status: ReviewRoundStatus;
  claimed?: ReviewRoundClaim;
  comments: ReviewComment[];
  changes: ReviewChangeSnapshot[];
}

export interface ReviewRangePointer {
  key: string;
  range: string;
  baseSnapshot: string;
  headSnapshot: string;
  baseRevision: string;
  headRevision: string;
  dir: string;
}

export interface ReviewRoundPointer {
  id: string;
  rangeKey: string;
  dir: string;
}

export interface ReviewStoreState {
  schema: typeof REVIEW_STORE_SCHEMA;
  ranges: ReviewRangePointer[];
  rounds: ReviewRoundPointer[];
}

export interface ReviewRangeFile {
  schema: typeof REVIEW_RANGE_SCHEMA;
  key: string;
  range: string;
  baseSnapshot: string;
  headSnapshot: string;
  baseRevision: string;
  headRevision: string;
  createdAt: string;
  drafts: ReviewDraft[];
}

export interface ReviewChangeRecord {
  schema: typeof REVIEW_CHANGE_SCHEMA;
  rangeKey: string;
  kind: ReviewChangeSnapshot['kind'];
  file: string;
  id?: string;
  fromFile?: string;
  base?: unknown;
  head?: unknown;
}

interface StoredReviewRound {
  id: string;
  schema: typeof REVIEW_ROUND_SCHEMA;
  range: string;
  rangeKey: string;
  baseSnapshot: string;
  headSnapshot: string;
  baseRevision: string;
  headRevision: string;
  summary: string;
  createdAt: string;
  status: ReviewRoundStatus;
  claimed?: ReviewRoundClaim;
  comments: ReviewComment[];
  changes: ReviewChangeRef[];
}

export interface ReviewViewState {
  rangeKey?: string;
  drafts: ReviewDraft[];
  /** Current-snapshot rounds plus older-snapshot rounds that still need human confirmation */
  rounds: ReviewRound[];
  /** Drafts that belong to other review ranges */
  historyDrafts: ReviewDraft[];
  /** Fully resolved rounds submitted against other (older) content snapshots */
  historyRounds: ReviewRound[];
}

export interface ReviewFeedbackRecord {
  schema: typeof REVIEW_FEEDBACK_SCHEMA;
  roundId: string;
  roundStatus: ReviewRoundStatus;
  range: string;
  rangeKey: string;
  baseSnapshot: string;
  headSnapshot: string;
  baseRevision: string;
  headRevision: string;
  submittedAt: string;
  roundSummary: string;
  commentId: string;
  author: string;
  createdAt: string;
  body: string;
  category?: string;
  severity?: string;
  anchor: ReviewAnchor;
  anchorStatus: ReviewAnchorStatus;
  commentStatus: ReviewCommentStatus;
  replies: ReviewReply[];
  resolvedAt?: string;
  reopenedAt?: string;
  changes: ReviewChangeSnapshot[];
}

export class ReviewError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ReviewError';
    this.code = code;
  }
}

export interface ReviewRangeIdentity {
  /** Original human-readable range specification used for display */
  range: string;
  /** Content-addressed directory key: `<baseSnapshot>..<headSnapshot>` */
  key: string;
  baseSnapshot: string;
  headSnapshot: string;
  /** Resolved metadata revision id (commit SHA, `index`, or `worktree`) */
  baseRevision: string;
  headRevision: string;
  /** Raw base revision for reading Git content (for example `WORKTREE` or `HEAD`) */
  baseRev: string;
  /** Raw head revision for reading Git content */
  headRev: string;
}

const STORE_FILENAME = 'state.json';
const RANGE_FILENAME = 'range.json';
const ROUND_FILENAME = 'round.json';
const RANGES_DIR = 'ranges';
const ROUNDS_DIR = 'rounds';
const CHANGES_DIR = 'changes';
const RANGE_KEY_PATTERN = /^snap-v1-[0-9a-f]{64}\.\.snap-v1-[0-9a-f]{64}$/;
const CHANGE_PATH_PATTERN = /^changes\/[A-Za-z0-9._-]+\.json$/;
const LOCK_FILENAME = 'lock';
const LOCK_TIMEOUT_MS = 2000;
const LOCK_RETRY_MS = 25;
const LOCK_STALE_MS = 10_000;
const CLAIM_LEASE_MS = 30 * 60 * 1000;
const WAIT_FALLBACK_MS = 1000;
const MAX_BODY_LENGTH = 4000;
const MAX_SUMMARY_LENGTH = 4000;
const MAX_QUOTE_LENGTH = 4000;
const MAX_LIST_ITEMS = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isInside(baseDir: string, target: string): boolean {
  const rel = relative(baseDir, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Directory of the local review store inside the repository's Git directory. */
export function reviewStoreDir(root: string): string {
  const result = spawnSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: root, encoding: 'utf8' });
  if (result.error !== undefined) {
    throw new ReviewError(Code.ReviewNotGit, `review requires a Git repository: ${result.error.message}`);
  }
  const gitDir = (result.stdout ?? '').trim();
  if ((result.status ?? 1) !== 0 || gitDir === '') {
    const detail = (result.stderr ?? '').trim();
    throw new ReviewError(Code.ReviewNotGit, `review requires a Git repository${detail === '' ? '' : `: ${detail}`}`);
  }
  return join(resolve(gitDir), 'testx', 'reviews');
}

function emptyState(): ReviewStoreState {
  return { schema: REVIEW_STORE_SCHEMA, ranges: [], rounds: [] };
}

function assertSchema(name: SchemaName, value: unknown, label: string): void {
  const validate = getValidator(name);
  if (validate(value)) return;
  const violation = toViolations(validate.errors)[0];
  const location = violation === undefined || violation.path === '' ? '/' : violation.path;
  const detail = violation === undefined ? 'schema validation failed' : `${location}: ${violation.message}`;
  throw new ReviewError(Code.ReviewStore, `${label} does not satisfy the ${name} schema (${detail})`);
}

function readJsonFile(target: string, label: string): unknown | undefined {
  let source: string;
  try {
    source = readFileSync(target, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new ReviewError(
      Code.ReviewStore,
      `could not read ${label}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  try {
    return JSON.parse(source);
  } catch (err) {
    throw new ReviewError(
      Code.ReviewStore,
      `${label} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function writeJsonAtomic(target: string, value: unknown): void {
  mkdirSync(dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  renameSync(temp, target);
}

function assertRangeKey(key: string): void {
  if (!RANGE_KEY_PATTERN.test(key)) {
    throw new ReviewError(Code.ReviewStore, `invalid review range directory key: ${key}`);
  }
}

function rangeDirectoryForKey(dir: string, key: string): string {
  assertRangeKey(key);
  const target = resolve(dir, RANGES_DIR, key);
  if (!isInside(dir, target)) {
    throw new ReviewError(Code.ReviewStore, `review range directory is outside the store: ${key}`);
  }
  return target;
}

function rangeDirectory(dir: string, pointer: ReviewRangePointer): string {
  assertRangeKey(pointer.key);
  const expected = `${RANGES_DIR}/${pointer.key}`;
  if (pointer.dir !== expected) {
    throw new ReviewError(Code.ReviewStore, `review range pointer has an unexpected directory: ${pointer.dir}`);
  }
  return rangeDirectoryForKey(dir, pointer.key);
}

function roundDirectory(dir: string, pointer: ReviewRoundPointer): string {
  assertRangeKey(pointer.rangeKey);
  if (pointer.id === '' || pointer.id === '.' || pointer.id === '..' || /[\\/]/.test(pointer.id)) {
    throw new ReviewError(Code.ReviewStore, `invalid review round id: ${pointer.id}`);
  }
  const expected = `${RANGES_DIR}/${pointer.rangeKey}/${ROUNDS_DIR}/${pointer.id}`;
  if (pointer.dir !== expected) {
    throw new ReviewError(Code.ReviewStore, `review round pointer has an unexpected directory: ${pointer.dir}`);
  }
  const target = resolve(dir, pointer.dir);
  if (!isInside(dir, target)) {
    throw new ReviewError(Code.ReviewStore, `review round directory is outside the store: ${pointer.dir}`);
  }
  return target;
}

function validateStatePointers(dir: string, state: ReviewStoreState): void {
  const rangeKeys = new Set<string>();
  for (const pointer of state.ranges) {
    assertRangeKey(pointer.key);
    if (pointer.key !== `${pointer.baseSnapshot}..${pointer.headSnapshot}`) {
      throw new ReviewError(Code.ReviewStore, `review range pointer key does not match its snapshots: ${pointer.key}`);
    }
    rangeDirectory(dir, pointer);
    if (rangeKeys.has(pointer.key)) {
      throw new ReviewError(Code.ReviewStore, `duplicate review range pointer: ${pointer.key}`);
    }
    rangeKeys.add(pointer.key);
  }
  const roundIds = new Set<string>();
  for (const pointer of state.rounds) {
    if (!rangeKeys.has(pointer.rangeKey)) {
      throw new ReviewError(Code.ReviewStore, `review round pointer references an unknown range: ${pointer.rangeKey}`);
    }
    roundDirectory(dir, pointer);
    if (roundIds.has(pointer.id)) {
      throw new ReviewError(Code.ReviewStore, `duplicate review round pointer: ${pointer.id}`);
    }
    roundIds.add(pointer.id);
  }
}

function loadStateFromDir(dir: string): ReviewStoreState {
  const target = join(dir, STORE_FILENAME);
  const parsed = readJsonFile(target, 'review store');
  if (parsed === undefined) return emptyState();
  assertSchema('review-store', parsed, 'review store');
  const state = parsed as ReviewStoreState;
  validateStatePointers(dir, state);
  return state;
}

function writeStateToDir(dir: string, state: ReviewStoreState): void {
  assertSchema('review-store', state, 'review store');
  validateStatePointers(dir, state);
  writeJsonAtomic(join(dir, STORE_FILENAME), state);
}

function withStoreLock<T>(dir: string, fn: () => T): T {
  mkdirSync(dir, { recursive: true });
  const lockPath = join(dir, LOCK_FILENAME);
  const started = Date.now();
  let fd: number | undefined;
  while (fd === undefined) {
    try {
      fd = openSync(lockPath, 'wx');
      writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw new ReviewError(
          Code.ReviewStore,
          `could not lock review store: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      try {
        if (Date.now() - statSync(lockPath).mtimeMs > LOCK_STALE_MS) {
          unlinkSync(lockPath);
          continue;
        }
      } catch {
        // The lock disappeared between open and stat; retry.
      }
      if (Date.now() - started > LOCK_TIMEOUT_MS) {
        throw new ReviewError(Code.ReviewClaimConflict, 'review store is busy; another process holds the lock');
      }
      sleepSync(LOCK_RETRY_MS);
    }
  }
  try {
    return fn();
  } finally {
    try {
      closeSync(fd);
    } catch {
      // Ignore close failures.
    }
    try {
      unlinkSync(lockPath);
    } catch {
      // Ignore unlock failures.
    }
  }
}

function newId(prefix: string, taken: ReadonlySet<string>): string {
  let id = `${prefix}-${randomUUID().slice(0, 12)}`;
  while (taken.has(id)) id = `${prefix}-${randomUUID().slice(0, 12)}`;
  return id;
}

function validateText(value: unknown, name: string, maxLength: number): string {
  if (typeof value !== 'string') {
    throw new ReviewError(Code.ReviewInvalidOperation, `${name} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed === '') throw new ReviewError(Code.ReviewInvalidOperation, `${name} must not be empty`);
  if (trimmed.length > maxLength) {
    throw new ReviewError(Code.ReviewInvalidOperation, `${name} must be at most ${maxLength} characters`);
  }
  return trimmed;
}

function validateOptionalCategory(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !(REVIEW_CATEGORIES as readonly string[]).includes(value)) {
    throw new ReviewError(Code.ReviewInvalidOperation, `invalid review category: ${String(value)}`);
  }
  return value;
}

function validateOptionalSeverity(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !(REVIEW_SEVERITIES as readonly string[]).includes(value)) {
    throw new ReviewError(Code.ReviewInvalidOperation, `invalid review severity: ${String(value)}`);
  }
  return value;
}

function resolveRevisionId(root: string, rev: string): string {
  if (rev === WORKTREE_REV) return 'worktree';
  if (rev === INDEX_REV) return 'index';
  const result = spawnSync('git', ['rev-parse', '--verify', `${rev}^{commit}`], {
    cwd: root,
    encoding: 'utf8',
  });
  if (result.error !== undefined) throw result.error;
  const id = (result.stdout ?? '').trim();
  if ((result.status ?? 1) !== 0 || id === '') {
    const detail = (result.stderr ?? '').trim();
    throw new Error(`cannot resolve ${rev} to a commit id${detail === '' ? '' : `: ${detail}`}`);
  }
  return id;
}

function resolveRangeIdentity(root: string, range: string): ReviewRangeIdentity {
  const resolved = resolveRange(root, range);
  const baseRevision = resolveRevisionId(root, resolved.base);
  const headRevision = resolveRevisionId(root, resolved.head);
  const baseSnapshot = snapshotIdAtRev(root, resolved.base);
  const headSnapshot = snapshotIdAtRev(root, resolved.head);
  return {
    range,
    key: `${baseSnapshot}..${headSnapshot}`,
    baseSnapshot,
    headSnapshot,
    baseRevision,
    headRevision,
    baseRev: resolved.base,
    headRev: resolved.head,
  };
}

function resolveValidRange(root: string, value: unknown): ReviewRangeIdentity {
  if (typeof value !== 'string') throw new ReviewError(Code.ReviewRangeUnavailable, 'review range must be a string');
  const range = value.trim();
  if (range === '' || parseRange(range) === undefined) {
    throw new ReviewError(Code.ReviewRangeUnavailable, `invalid review range: ${range} (expected <base>..<head>)`);
  }
  try {
    return resolveRangeIdentity(root, range);
  } catch (err) {
    if (err instanceof ReviewError) throw err;
    throw new ReviewError(
      Code.ReviewRangeUnavailable,
      `invalid review range ${range}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/** Resolve a review range to its content-addressed snapshot identity. */
export function resolveReviewRange(root: string, range: string): ReviewRangeIdentity {
  return resolveValidRange(root, range);
}

function normalizeAnchor(root: string, value: unknown): ReviewAnchor {
  if (!isRecord(value)) throw new ReviewError(Code.ReviewInvalidOperation, 'comment anchor must be an object');
  const kind = value['kind'];
  if (kind !== 'case' && kind !== 'field' && kind !== 'tag' && kind !== 'step' && kind !== 'dir' && kind !== 'round') {
    throw new ReviewError(Code.ReviewInvalidOperation, `invalid comment anchor kind: ${String(kind)}`);
  }
  if (kind === 'round') return { kind: 'round', file: '' };

  if (kind === 'dir') {
    const rawDir = value['dir'];
    if (typeof rawDir !== 'string') {
      throw new ReviewError(Code.ReviewInvalidOperation, 'directory comment anchor needs a dir path');
    }
    const normalizedDir = rawDir.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
    if (
      isAbsolute(rawDir) ||
      normalizedDir.includes('\0') ||
      (normalizedDir !== '' &&
        normalizedDir.split('/').some((segment) => segment === '' || segment === '.' || segment === '..'))
    ) {
      throw new ReviewError(Code.ReviewInvalidOperation, `invalid comment anchor directory: ${rawDir}`);
    }
    const anchor: ReviewAnchor = { kind: 'dir', file: dirMetaFileFor(normalizedDir), dir: normalizedDir };
    if (typeof value['field'] === 'string' && value['field'].trim() !== '') anchor.field = value['field'].trim();
    if (value['side'] === 'base' || value['side'] === 'head') anchor.side = value['side'];
    const quote = value['quote'];
    if (typeof quote !== 'string' || quote.length === 0) {
      throw new ReviewError(Code.ReviewInvalidOperation, 'dir comment anchor requires a non-empty quote');
    }
    anchor.quote = quote.slice(0, MAX_QUOTE_LENGTH);
    return anchor;
  }

  const file = value['file'];
  if (typeof file !== 'string' || file.trim() === '' || isAbsolute(file) || !file.endsWith('.testx.yaml')) {
    throw new ReviewError(Code.ReviewInvalidOperation, 'comment anchor needs a repository-relative .testx.yaml file');
  }
  const normalizedFile = file.replaceAll('\\', '/');
  if (!isInside(root, resolve(root, normalizedFile))) {
    throw new ReviewError(Code.ReviewInvalidOperation, `comment anchor file is outside the repository: ${file}`);
  }
  if (normalizedFile.split('/').includes('..')) {
    throw new ReviewError(Code.ReviewInvalidOperation, `comment anchor file is outside the repository: ${file}`);
  }

  const anchor: ReviewAnchor = { kind, file: normalizedFile };
  if (typeof value['caseId'] === 'string' && value['caseId'].trim() !== '') anchor.caseId = value['caseId'].trim();
  if (typeof value['field'] === 'string' && value['field'].trim() !== '') anchor.field = value['field'].trim();
  if (typeof value['tag'] === 'string' && value['tag'].trim() !== '') anchor.tag = value['tag'].trim();
  if (value['stepIndex'] !== undefined) {
    if (typeof value['stepIndex'] !== 'number' || !Number.isInteger(value['stepIndex']) || value['stepIndex'] < 0) {
      throw new ReviewError(Code.ReviewInvalidOperation, 'comment anchor stepIndex must be a non-negative integer');
    }
    anchor.stepIndex = value['stepIndex'];
  }
  if (typeof value['stepField'] === 'string' && value['stepField'].trim() !== '') {
    anchor.stepField = value['stepField'].trim();
  }
  if (value['side'] === 'base' || value['side'] === 'head') anchor.side = value['side'];
  const quote = value['quote'];
  if (typeof quote !== 'string' || quote.length === 0) {
    throw new ReviewError(Code.ReviewInvalidOperation, `${kind} comment anchor requires a non-empty quote`);
  }
  anchor.quote = quote.slice(0, MAX_QUOTE_LENGTH);

  if (kind === 'field' && anchor.field === undefined) {
    throw new ReviewError(Code.ReviewInvalidOperation, 'field comment anchor requires a field');
  }
  if (kind === 'tag' && anchor.tag === undefined) {
    throw new ReviewError(Code.ReviewInvalidOperation, 'tag comment anchor requires a tag');
  }
  if (kind === 'step' && anchor.stepIndex === undefined) {
    throw new ReviewError(Code.ReviewInvalidOperation, 'step comment anchor requires a stepIndex');
  }
  return anchor;
}

function validateStringList(value: unknown, name: string): string[] {
  if (value === undefined) return [];
  if (!isStringArray(value)) throw new ReviewError(Code.ReviewInvalidOperation, `${name} must be a string array`);
  if (value.length > MAX_LIST_ITEMS) {
    throw new ReviewError(Code.ReviewInvalidOperation, `${name} must contain at most ${MAX_LIST_ITEMS} items`);
  }
  return value.map((item) => item.trim()).filter((item) => item !== '');
}

function versionsByFile(
  versions: ReadonlyMap<string, { file: string; data: Record<string, unknown> }>,
): Map<string, { file: string; data: Record<string, unknown> }> {
  const byFile = new Map<string, { file: string; data: Record<string, unknown> }>();
  for (const version of versions.values()) byFile.set(version.file, version);
  return byFile;
}

function isDirMetaFile(file: string): boolean {
  return file === '.testx.yaml' || file.endsWith('/.testx.yaml');
}

function dirMetaFileFor(dir: string): string {
  return dir === '' ? '.testx.yaml' : `${dir}/.testx.yaml`;
}

function snapshotChanges(root: string, identity: ReviewRangeIdentity): ReviewChangeSnapshot[] {
  let changes: ReviewChangeSnapshot[];
  try {
    const base = loadCaseVersionsAtRev(root, identity.baseRev);
    const head = loadCaseVersionsAtRev(root, identity.headRev);
    const baseDirMetas = loadDirMetaVersionsAtRev(root, identity.baseRev);
    const headDirMetas = loadDirMetaVersionsAtRev(root, identity.headRev);
    const diff = diffRepos(base, head, baseDirMetas, headDirMetas);
    const baseByFile = versionsByFile(base);
    const headByFile = versionsByFile(head);
    const baseMetaByFile = versionsByFile(baseDirMetas);
    const headMetaByFile = versionsByFile(headDirMetas);
    changes = [];
    for (const item of diff.added) {
      const version = headByFile.get(item.file);
      changes.push({
        kind: 'added',
        file: item.file,
        ...(item.id === undefined ? {} : { id: item.id }),
        ...(version === undefined ? {} : { head: version.data }),
      });
    }
    for (const item of diff.removed) {
      const version = baseByFile.get(item.file);
      changes.push({
        kind: 'removed',
        file: item.file,
        ...(item.id === undefined ? {} : { id: item.id }),
        ...(version === undefined ? {} : { base: version.data }),
      });
    }
    for (const change of diff.modified) {
      const baseVersion = baseByFile.get(change.fromFile ?? change.file);
      const headVersion = headByFile.get(change.file);
      changes.push({
        kind: 'modified',
        file: change.file,
        ...(change.id === undefined ? {} : { id: change.id }),
        ...(change.fromFile === undefined ? {} : { fromFile: change.fromFile }),
        ...(baseVersion === undefined ? {} : { base: baseVersion.data }),
        ...(headVersion === undefined ? {} : { head: headVersion.data }),
      });
    }
    for (const item of diff.formatOnly) {
      const version = headByFile.get(item.file);
      changes.push({
        kind: 'formatOnly',
        file: item.file,
        ...(item.id === undefined ? {} : { id: item.id }),
        ...(version === undefined ? {} : { head: version.data }),
      });
    }
    for (const meta of diff.dirMetas) {
      const baseVersion = baseMetaByFile.get(meta.file);
      const headVersion = headMetaByFile.get(meta.file);
      if (meta.kind === 'added' || meta.kind === 'formatOnly') {
        changes.push({
          kind: meta.kind,
          file: meta.file,
          ...(headVersion === undefined ? {} : { head: headVersion.data }),
        });
      } else if (meta.kind === 'removed') {
        changes.push({
          kind: meta.kind,
          file: meta.file,
          ...(baseVersion === undefined ? {} : { base: baseVersion.data }),
        });
      } else {
        changes.push({
          kind: meta.kind,
          file: meta.file,
          ...(baseVersion === undefined ? {} : { base: baseVersion.data }),
          ...(headVersion === undefined ? {} : { head: headVersion.data }),
        });
      }
    }
  } catch (err) {
    if (err instanceof ReviewError) throw err;
    throw new ReviewError(
      Code.ReviewRangeUnavailable,
      `could not compute diff for ${identity.range}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return changes;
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

function valueQuoteCandidates(value: unknown): string[] {
  const texts = new Set<string>();
  if (typeof value === 'string') {
    texts.add(value);
    texts.add(JSON.stringify(value));
  } else {
    texts.add(canonicalJson(value));
    if (value === null || typeof value === 'number' || typeof value === 'boolean') texts.add(String(value));
  }
  return [...texts];
}

function quoteMatchesText(text: string, quote: string): boolean {
  if (quote === '') return false;
  if (text === quote) return true;
  if (quote.length >= MAX_QUOTE_LENGTH && text.startsWith(quote)) return true;
  return false;
}

function quoteMatchesValue(value: unknown, quote: string): boolean {
  if (quote === '') return false;
  for (const text of valueQuoteCandidates(value)) {
    if (quoteMatchesText(text, quote)) return true;
  }
  return false;
}

function stepMatchesQuote(step: unknown, quote: string, stepField: string | undefined): boolean {
  if (quote === '') return false;
  if (quoteMatchesText(canonicalJson(step), quote)) return true;
  if (typeof step === 'string' && quoteMatchesText(step, quote)) return true;
  if (isRecord(step)) {
    const action = step['action'];
    if (typeof action === 'string' && quoteMatchesText(action, quote)) return true;
    if (stepField !== undefined && Object.hasOwn(step, stepField)) {
      for (const text of valueQuoteCandidates(step[stepField])) {
        if (quoteMatchesText(text, quote)) return true;
      }
    }
  }
  return false;
}

function parseQuoteObject(quote: string): Record<string, unknown> | undefined {
  if (!quote.startsWith('{')) return undefined;
  try {
    const parsed: unknown = JSON.parse(quote);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function dataId(data: unknown): string | undefined {
  return isRecord(data) && typeof data['id'] === 'string' ? data['id'] : undefined;
}

function changeMatchesFile(change: ReviewChangeSnapshot, file: string): boolean {
  return change.file === file || change.fromFile === file;
}

function findChangeForAnchor(
  anchor: ReviewAnchor,
  changes: readonly ReviewChangeSnapshot[],
): ReviewChangeSnapshot | undefined {
  if (anchor.caseId !== undefined) {
    const byId = changes.filter(
      (change) =>
        change.id === anchor.caseId || dataId(change.base) === anchor.caseId || dataId(change.head) === anchor.caseId,
    );
    if (byId.length === 1) return byId[0];
    if (byId.length > 1) {
      const byFile = byId.find((change) => changeMatchesFile(change, anchor.file));
      if (byFile !== undefined) return byFile;
      return undefined;
    }
  }
  const byFile = changes.filter((change) => changeMatchesFile(change, anchor.file));
  return byFile[0];
}

/**
 * Resolve an anchor against a frozen set of change snapshots.
 *
 * Cases/fields/tags must exist on the targeted side (missing target -> `outdated`;
 * present object whose value differs from the frozen quote -> `changed`). Steps
 * are located by content quote/fingerprint rather than trusting stepIndex alone:
 * a unique match at a different index is `relocated`; zero or multiple matches
 * are `outdated` so the comment is never silently attached to the wrong step.
 * Round-level remarks are always `valid`.
 */
export function resolveAnchorStatus(
  anchor: ReviewAnchor,
  changes: readonly ReviewChangeSnapshot[],
): ReviewAnchorStatus {
  if (anchor.kind === 'round') return 'valid';
  if (anchor.kind === 'dir') {
    const dir = anchor.dir ?? '';
    const metaFile = dirMetaFileFor(dir);
    if (anchor.field !== undefined) {
      const change = changes.find((item) => item.file === metaFile && isDirMetaFile(item.file));
      if (change === undefined) return 'outdated';
      const side: ReviewSide = anchor.side ?? (change.kind === 'removed' ? 'base' : 'head');
      const rawData = side === 'base' ? change.base : change.head;
      if (!isRecord(rawData) || !Object.hasOwn(rawData, anchor.field)) return 'outdated';
      return quoteMatchesValue(rawData[anchor.field], anchor.quote ?? '') ? 'valid' : 'changed';
    }
    if (dir === '') return changes.length > 0 ? 'valid' : 'outdated';
    const prefix = `${dir}/`;
    const inDir = changes.some(
      (change) =>
        change.file === metaFile ||
        change.file.startsWith(prefix) ||
        (change.fromFile !== undefined && change.fromFile.startsWith(prefix)),
    );
    return inDir ? 'valid' : 'outdated';
  }
  const change = findChangeForAnchor(anchor, changes);
  if (change === undefined) return 'outdated';
  const side: ReviewSide = anchor.side ?? (change.kind === 'removed' ? 'base' : 'head');
  const rawData = side === 'base' ? change.base : change.head;
  if (!isRecord(rawData)) return 'outdated';
  const data = rawData;
  const quote = anchor.quote ?? '';

  if (anchor.kind === 'case') {
    const title = data['title'];
    if (typeof title !== 'string') return 'valid';
    return quoteMatchesValue(title, quote) ? 'valid' : 'changed';
  }
  if (anchor.kind === 'field') {
    if (anchor.field === undefined || !Object.hasOwn(data, anchor.field)) return 'outdated';
    return quoteMatchesValue(data[anchor.field], quote) ? 'valid' : 'changed';
  }
  if (anchor.kind === 'tag') {
    const rawTags = data['tags'];
    const tags = Array.isArray(rawTags) ? rawTags : [];
    if (anchor.tag === undefined || !tags.includes(anchor.tag)) return 'outdated';
    return quoteMatchesValue(anchor.tag, quote) ? 'valid' : 'changed';
  }
  if (anchor.kind === 'step') {
    const rawSteps = data['steps'];
    const steps = Array.isArray(rawSteps) ? rawSteps : [];
    const matches: number[] = [];
    steps.forEach((step, index) => {
      if (stepMatchesQuote(step, quote, anchor.stepField)) matches.push(index);
    });
    if (matches.length !== 1) return 'outdated';
    const index = matches[0]!;
    const step = steps[index];
    if (anchor.stepField !== undefined) {
      if (!isRecord(step) || !Object.hasOwn(step, anchor.stepField)) return 'outdated';
      const original = parseQuoteObject(quote);
      if (original !== undefined && Object.hasOwn(original, anchor.stepField)) {
        if (canonicalJson(original[anchor.stepField]) !== canonicalJson(step[anchor.stepField])) return 'changed';
      }
    }
    if (anchor.stepIndex !== undefined && index !== anchor.stepIndex) return 'relocated';
    return 'valid';
  }
  return 'outdated';
}

function loadRangeFile(dir: string, pointer: ReviewRangePointer): ReviewRangeFile {
  const target = join(rangeDirectory(dir, pointer), RANGE_FILENAME);
  const parsed = readJsonFile(target, `review range ${pointer.key}`);
  if (parsed === undefined) throw new ReviewError(Code.ReviewStore, `review range file is missing: ${target}`);
  assertSchema('review-range', parsed, `review range ${pointer.key}`);
  const file = parsed as ReviewRangeFile;
  if (
    file.key !== pointer.key ||
    file.range !== pointer.range ||
    file.baseSnapshot !== pointer.baseSnapshot ||
    file.headSnapshot !== pointer.headSnapshot ||
    file.baseRevision !== pointer.baseRevision ||
    file.headRevision !== pointer.headRevision
  ) {
    throw new ReviewError(Code.ReviewStore, `review range file does not match its index pointer: ${target}`);
  }
  return file;
}

function writeRangeFile(dir: string, pointer: ReviewRangePointer, file: ReviewRangeFile): void {
  assertSchema('review-range', file, `review range ${pointer.key}`);
  writeJsonAtomic(join(rangeDirectory(dir, pointer), RANGE_FILENAME), file);
}

interface RangeChangeFile {
  ref: ReviewChangeRef;
  record: ReviewChangeRecord;
}

function snapshotFromRecord(record: ReviewChangeRecord): ReviewChangeSnapshot {
  return {
    kind: record.kind,
    file: record.file,
    ...(record.id === undefined ? {} : { id: record.id }),
    ...(record.fromFile === undefined ? {} : { fromFile: record.fromFile }),
    ...(record.base === undefined ? {} : { base: record.base }),
    ...(record.head === undefined ? {} : { head: record.head }),
  };
}

function buildRangeChangeFiles(rangeKey: string, changes: readonly ReviewChangeSnapshot[]): RangeChangeFile[] {
  return changes.map((change, index) => {
    const path = `${CHANGES_DIR}/${changeFileName(change, index)}`;
    const record: ReviewChangeRecord = {
      schema: REVIEW_CHANGE_SCHEMA,
      rangeKey,
      kind: change.kind,
      file: change.file,
      ...(change.id === undefined ? {} : { id: change.id }),
      ...(change.fromFile === undefined ? {} : { fromFile: change.fromFile }),
      ...(change.base === undefined ? {} : { base: change.base }),
      ...(change.head === undefined ? {} : { head: change.head }),
    };
    assertSchema('review-change', record, `review change ${change.file}`);
    const ref: ReviewChangeRef = {
      kind: change.kind,
      file: change.file,
      ...(change.id === undefined ? {} : { id: change.id }),
      path,
    };
    return { ref, record };
  });
}

function ensureRange(
  dir: string,
  state: ReviewStoreState,
  identity: ReviewRangeIdentity,
  now: string,
  changes: readonly ReviewChangeSnapshot[],
): { pointer: ReviewRangePointer; file: ReviewRangeFile } {
  const existing = state.ranges.find((item) => item.key === identity.key);
  if (existing !== undefined) {
    return { pointer: existing, file: loadRangeFile(dir, existing) };
  }
  const pointer: ReviewRangePointer = {
    key: identity.key,
    range: identity.range,
    baseSnapshot: identity.baseSnapshot,
    headSnapshot: identity.headSnapshot,
    baseRevision: identity.baseRevision,
    headRevision: identity.headRevision,
    dir: `${RANGES_DIR}/${identity.key}`,
  };
  const file: ReviewRangeFile = {
    schema: REVIEW_RANGE_SCHEMA,
    key: identity.key,
    range: identity.range,
    baseSnapshot: identity.baseSnapshot,
    headSnapshot: identity.headSnapshot,
    baseRevision: identity.baseRevision,
    headRevision: identity.headRevision,
    createdAt: now,
    drafts: [],
  };
  const rangeDir = rangeDirectory(dir, pointer);
  const entries = buildRangeChangeFiles(identity.key, changes);
  for (const entry of entries) {
    writeJsonAtomic(join(rangeDir, entry.ref.path), entry.record);
  }
  state.ranges.push(pointer);
  return { pointer, file };
}

function loadStoredRound(dir: string, pointer: ReviewRoundPointer): StoredReviewRound {
  const target = join(roundDirectory(dir, pointer), ROUND_FILENAME);
  const parsed = readJsonFile(target, `review round ${pointer.id}`);
  if (parsed === undefined) throw new ReviewError(Code.ReviewStore, `review round file is missing: ${target}`);
  assertSchema('review-round', parsed, `review round ${pointer.id}`);
  const stored = parsed as StoredReviewRound;
  if (
    stored.id !== pointer.id ||
    stored.rangeKey !== pointer.rangeKey ||
    stored.rangeKey !== `${stored.baseSnapshot}..${stored.headSnapshot}`
  ) {
    throw new ReviewError(Code.ReviewStore, `review round file does not match its index pointer: ${target}`);
  }
  return stored;
}

function writeStoredRound(dir: string, pointer: ReviewRoundPointer, stored: StoredReviewRound): void {
  assertSchema('review-round', stored, `review round ${stored.id}`);
  writeJsonAtomic(join(roundDirectory(dir, pointer), ROUND_FILENAME), stored);
}

function loadChangeSnapshot(rangeDir: string, rangeKey: string, ref: ReviewChangeRef): ReviewChangeSnapshot {
  if (!CHANGE_PATH_PATTERN.test(ref.path) || ref.path.includes('..')) {
    throw new ReviewError(Code.ReviewStore, `invalid review change path: ${ref.path}`);
  }
  const changesDir = join(rangeDir, CHANGES_DIR);
  const target = resolve(rangeDir, ref.path);
  if (!isInside(changesDir, target)) {
    throw new ReviewError(Code.ReviewStore, `review change file is outside the range directory: ${ref.path}`);
  }
  const parsed = readJsonFile(target, `review change ${ref.file}`);
  if (parsed === undefined) throw new ReviewError(Code.ReviewStore, `review change file is missing: ${target}`);
  assertSchema('review-change', parsed, `review change ${ref.file}`);
  const record = parsed as ReviewChangeRecord;
  if (
    record.rangeKey !== rangeKey ||
    record.kind !== ref.kind ||
    record.file !== ref.file ||
    (ref.id !== undefined && record.id !== ref.id)
  ) {
    throw new ReviewError(Code.ReviewStore, `review change file does not match range ${rangeKey}: ${target}`);
  }
  return snapshotFromRecord(record);
}

function loadRangeChanges(
  dir: string,
  pointer: ReviewRangePointer,
): { refs: ReviewChangeRef[]; snapshots: ReviewChangeSnapshot[] } {
  const changesDir = join(rangeDirectory(dir, pointer), CHANGES_DIR);
  let names: string[];
  try {
    names = readdirSync(changesDir)
      .filter((name) => name.endsWith('.json'))
      .sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { refs: [], snapshots: [] };
    throw new ReviewError(
      Code.ReviewStore,
      `could not read review changes for ${pointer.key}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const entries: { ref: ReviewChangeRef; snapshot: ReviewChangeSnapshot }[] = [];
  for (const name of names) {
    const path = `${CHANGES_DIR}/${name}`;
    const target = join(changesDir, name);
    const parsed = readJsonFile(target, `review change ${name}`);
    if (parsed === undefined) throw new ReviewError(Code.ReviewStore, `review change file is missing: ${target}`);
    assertSchema('review-change', parsed, `review change ${name}`);
    const record = parsed as ReviewChangeRecord;
    if (record.rangeKey !== pointer.key) {
      throw new ReviewError(Code.ReviewStore, `review change file does not belong to range ${pointer.key}: ${target}`);
    }
    const snapshot = snapshotFromRecord(record);
    entries.push({
      ref: {
        kind: snapshot.kind,
        file: snapshot.file,
        ...(snapshot.id === undefined ? {} : { id: snapshot.id }),
        path,
      },
      snapshot,
    });
  }
  entries.sort(
    (a, b) =>
      a.snapshot.file.localeCompare(b.snapshot.file) ||
      a.snapshot.kind.localeCompare(b.snapshot.kind) ||
      (a.snapshot.id ?? '').localeCompare(b.snapshot.id ?? '') ||
      a.ref.path.localeCompare(b.ref.path),
  );
  return {
    refs: entries.map((entry) => entry.ref),
    snapshots: entries.map((entry) => entry.snapshot),
  };
}

function toLogicalRound(dir: string, pointer: ReviewRoundPointer, stored: StoredReviewRound): ReviewRound {
  const rangeDir = rangeDirectoryForKey(dir, pointer.rangeKey);
  const changes = stored.changes.map((ref) => loadChangeSnapshot(rangeDir, pointer.rangeKey, ref));
  return {
    id: stored.id,
    schema: stored.schema,
    range: stored.range,
    rangeKey: stored.rangeKey,
    baseSnapshot: stored.baseSnapshot,
    headSnapshot: stored.headSnapshot,
    baseRevision: stored.baseRevision,
    headRevision: stored.headRevision,
    summary: stored.summary,
    createdAt: stored.createdAt,
    status: stored.status,
    ...(stored.claimed === undefined ? {} : { claimed: stored.claimed }),
    comments: stored.comments,
    changes,
  };
}

function loadRound(dir: string, pointer: ReviewRoundPointer): ReviewRound {
  return toLogicalRound(dir, pointer, loadStoredRound(dir, pointer));
}

function changeFileName(change: ReviewChangeSnapshot, index: number): string {
  const digest = createHash('sha256')
    .update(`${index}\0${change.kind}\0${change.file}\0${change.id ?? ''}`)
    .digest('hex')
    .slice(0, 10);
  const slug =
    change.file
      .replace(/\.testx\.yaml$/, '')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')
      .slice(0, 60) || 'change';
  return `${slug}-${digest}.json`;
}

function insertNewRound(
  dir: string,
  state: ReviewStoreState,
  rangePointer: ReviewRangePointer,
  roundId: string,
  summary: string,
  createdAt: string,
  comments: ReviewComment[],
  refs: ReviewChangeRef[],
): ReviewRound {
  const pointer: ReviewRoundPointer = {
    id: roundId,
    rangeKey: rangePointer.key,
    dir: `${RANGES_DIR}/${rangePointer.key}/${ROUNDS_DIR}/${roundId}`,
  };
  const roundDir = roundDirectory(dir, pointer);
  const stored: StoredReviewRound = {
    id: roundId,
    schema: REVIEW_ROUND_SCHEMA,
    range: rangePointer.range,
    rangeKey: rangePointer.key,
    baseSnapshot: rangePointer.baseSnapshot,
    headSnapshot: rangePointer.headSnapshot,
    baseRevision: rangePointer.baseRevision,
    headRevision: rangePointer.headRevision,
    summary,
    createdAt,
    status: 'submitted',
    comments,
    changes: refs,
  };
  assertSchema('review-round', stored, `review round ${roundId}`);
  writeJsonAtomic(join(roundDir, ROUND_FILENAME), stored);
  state.rounds.push(pointer);
  return toLogicalRound(dir, pointer, stored);
}

function collectRoundIds(dir: string, state: ReviewStoreState): Set<string> {
  const ids = new Set<string>();
  for (const pointer of state.rounds) {
    const stored = loadStoredRound(dir, pointer);
    for (const comment of stored.comments) {
      ids.add(comment.id);
      for (const reply of comment.replies) ids.add(reply.id);
    }
  }
  return ids;
}

function collectDraftIds(dir: string, state: ReviewStoreState, skipKey: string, current: ReviewRangeFile): Set<string> {
  const ids = new Set<string>();
  for (const pointer of state.ranges) {
    const file = pointer.key === skipKey ? current : loadRangeFile(dir, pointer);
    for (const draft of file.drafts) ids.add(draft.id);
  }
  return ids;
}

function resolveRangeKeyFilter(value: string): string {
  if (!RANGE_KEY_PATTERN.test(value)) {
    throw new ReviewError(Code.ReviewRangeUnavailable, `invalid review range key: ${value}`);
  }
  return value;
}

function roundNeedsConfirmation(round: ReviewRound): boolean {
  return round.comments.some((comment) => comment.status !== 'resolved');
}

/**
 * Return drafts and rounds, optionally filtered to one content snapshot range.
 * Active comments are independent of the content snapshot: drafts for the same
 * requested range stay in `drafts` even when the content snapshot has changed,
 * and older-snapshot rounds stay in `rounds` while any comment still needs human
 * confirmation. Drafts from other review ranges go to `historyDrafts`; only
 * fully resolved older-snapshot rounds go to `historyRounds`.
 */
export function getReviewState(root: string, range?: string, rangeKey?: string): ReviewViewState {
  const dir = reviewStoreDir(root);
  const state = loadStateFromDir(dir);
  const trimmedKey = rangeKey?.trim() ?? '';
  const trimmedRange = range?.trim() ?? '';
  let filterKey: string | undefined;
  if (trimmedKey !== '') {
    filterKey = resolveRangeKeyFilter(trimmedKey);
  } else if (trimmedRange !== '') {
    filterKey = resolveValidRange(root, trimmedRange).key;
  }
  const requestedRange =
    trimmedRange !== '' ? trimmedRange : state.ranges.find((item) => item.key === filterKey)?.range;
  const result: ReviewViewState = { drafts: [], rounds: [], historyDrafts: [], historyRounds: [] };
  if (filterKey !== undefined) result.rangeKey = filterKey;
  for (const pointer of state.ranges) {
    const file = loadRangeFile(dir, pointer);
    const active =
      filterKey === undefined ||
      pointer.key === filterKey ||
      (requestedRange !== undefined && pointer.range === requestedRange);
    if (active) result.drafts.push(...file.drafts);
    else result.historyDrafts.push(...file.drafts);
  }
  for (const pointer of state.rounds) {
    const round = loadRound(dir, pointer);
    const sameSnapshot = filterKey === undefined || pointer.rangeKey === filterKey;
    if (sameSnapshot || roundNeedsConfirmation(round)) result.rounds.push(round);
    else result.historyRounds.push(round);
  }
  return result;
}

export interface CreateDraftInput {
  range: unknown;
  rangeKey?: unknown;
  anchor: unknown;
  body: unknown;
  category?: unknown;
  severity?: unknown;
}

export function createDraft(root: string, input: CreateDraftInput): ReviewDraft {
  const dir = reviewStoreDir(root);
  const identity = resolveValidRange(root, input.range);
  const rawKey = input.rangeKey;
  if (rawKey !== undefined && rawKey !== null && rawKey !== '') {
    if (typeof rawKey !== 'string') {
      throw new ReviewError(Code.ReviewRangeUnavailable, 'review range key must be a string');
    }
    const providedKey = resolveRangeKeyFilter(rawKey.trim());
    if (providedKey !== identity.key) {
      throw new ReviewError(
        Code.ReviewRangeUnavailable,
        `review range changed since it was loaded (expected ${providedKey}, current ${identity.key}); refresh the diff`,
      );
    }
  }
  const anchor = normalizeAnchor(root, input.anchor);
  const body = validateText(input.body, 'comment body', MAX_BODY_LENGTH);
  const category = validateOptionalCategory(input.category);
  const severity = validateOptionalSeverity(input.severity);
  const changes = snapshotChanges(root, identity);
  return withStoreLock(dir, () => {
    const state = loadStateFromDir(dir);
    const now = new Date().toISOString();
    const range = ensureRange(dir, state, identity, now, changes);
    const taken = collectDraftIds(dir, state, range.pointer.key, range.file);
    for (const id of collectRoundIds(dir, state)) taken.add(id);
    const draft: ReviewDraft = {
      id: newId('c', taken),
      range: identity.range,
      rangeKey: identity.key,
      author: 'reviewer',
      createdAt: now,
      updatedAt: now,
      body,
      ...(category === undefined ? {} : { category }),
      ...(severity === undefined ? {} : { severity }),
      anchor,
    };
    range.file.drafts.push(draft);
    writeRangeFile(dir, range.pointer, range.file);
    writeStateToDir(dir, state);
    return draft;
  });
}

export interface UpdateDraftInput {
  id: unknown;
  body: unknown;
  category?: unknown;
  severity?: unknown;
}

export function updateDraft(root: string, input: UpdateDraftInput): ReviewDraft {
  if (typeof input.id !== 'string' || input.id.trim() === '') {
    throw new ReviewError(Code.ReviewInvalidOperation, 'draft id is required');
  }
  const id = input.id.trim();
  const body = validateText(input.body, 'comment body', MAX_BODY_LENGTH);
  const category = validateOptionalCategory(input.category);
  const severity = validateOptionalSeverity(input.severity);
  const dir = reviewStoreDir(root);
  return withStoreLock(dir, () => {
    const state = loadStateFromDir(dir);
    for (const pointer of state.ranges) {
      const file = loadRangeFile(dir, pointer);
      const draft = file.drafts.find((item) => item.id === id);
      if (draft === undefined) continue;
      draft.body = body;
      draft.updatedAt = new Date().toISOString();
      if (category === undefined) delete draft.category;
      else draft.category = category;
      if (severity === undefined) delete draft.severity;
      else draft.severity = severity;
      writeRangeFile(dir, pointer, file);
      return draft;
    }
    throw new ReviewError(Code.ReviewCommentNotFound, `draft not found: ${id}`);
  });
}

export function deleteDraft(root: string, id: unknown): { id: string } {
  if (typeof id !== 'string' || id.trim() === '') {
    throw new ReviewError(Code.ReviewInvalidOperation, 'draft id is required');
  }
  const trimmed = id.trim();
  const dir = reviewStoreDir(root);
  return withStoreLock(dir, () => {
    const state = loadStateFromDir(dir);
    for (const pointer of state.ranges) {
      const file = loadRangeFile(dir, pointer);
      const index = file.drafts.findIndex((draft) => draft.id === trimmed);
      if (index === -1) continue;
      file.drafts.splice(index, 1);
      writeRangeFile(dir, pointer, file);
      return { id: trimmed };
    }
    throw new ReviewError(Code.ReviewCommentNotFound, `draft not found: ${trimmed}`);
  });
}

export interface SubmitRoundInput {
  range?: unknown;
  rangeKey?: unknown;
  summary?: unknown;
}

export function submitRound(root: string, input: SubmitRoundInput): ReviewRound {
  const dir = reviewStoreDir(root);
  const summary = input.summary === undefined ? '' : validateOptionalSummary(input.summary);
  const rawKey = input.rangeKey;
  const hasRange = typeof input.range === 'string' && input.range.trim() !== '';
  let explicitKey: string | undefined;
  if (rawKey !== undefined && rawKey !== null && rawKey !== '') {
    if (typeof rawKey !== 'string') {
      throw new ReviewError(Code.ReviewRangeUnavailable, 'review range key must be a string');
    }
    explicitKey = resolveRangeKeyFilter(rawKey.trim());
  }
  const identity = explicitKey === undefined || hasRange ? resolveValidRange(root, input.range) : undefined;
  const currentChanges = identity === undefined ? undefined : snapshotChanges(root, identity);
  return withStoreLock(dir, () => {
    const state = loadStateFromDir(dir);
    let targetPointer: ReviewRangePointer | undefined;
    let targetRange: string;
    if (identity !== undefined) {
      targetPointer = state.ranges.find((item) => item.key === identity.key);
      targetRange = identity.range;
    } else {
      targetPointer = state.ranges.find((item) => item.key === explicitKey);
      if (targetPointer === undefined) {
        throw new ReviewError(Code.ReviewInvalidOperation, `no draft comments to submit for range ${explicitKey}`);
      }
      targetRange = targetPointer.range;
    }
    const targetKey = identity?.key ?? explicitKey!;
    const matching: { pointer: ReviewRangePointer; file: ReviewRangeFile }[] = [];
    for (const pointer of state.ranges) {
      if (pointer.key === targetKey || pointer.range === targetRange) {
        matching.push({ pointer, file: loadRangeFile(dir, pointer) });
      }
    }
    const drafts = matching.flatMap((entry) => entry.file.drafts);
    if (drafts.length === 0) {
      const label = hasRange ? String(input.range).trim() : targetRange;
      throw new ReviewError(Code.ReviewInvalidOperation, `no draft comments to submit for range ${label}`);
    }
    const now = new Date().toISOString();
    const target =
      targetPointer === undefined
        ? ensureRange(dir, state, identity!, now, currentChanges!)
        : (matching.find((entry) => entry.pointer.key === targetPointer.key) ?? {
            pointer: targetPointer,
            file: loadRangeFile(dir, targetPointer),
          });
    const frozen = loadRangeChanges(dir, target.pointer);
    const taken = new Set(state.rounds.map((item) => item.id));
    const roundId = newId('r', taken);
    const comments: ReviewComment[] = drafts.map((draft) => ({
      id: draft.id,
      range: draft.range,
      author: draft.author,
      createdAt: draft.createdAt,
      body: draft.body,
      ...(draft.category === undefined ? {} : { category: draft.category }),
      ...(draft.severity === undefined ? {} : { severity: draft.severity }),
      anchor: draft.anchor,
      anchorStatus: resolveAnchorStatus(draft.anchor, frozen.snapshots),
      status: 'submitted',
      replies: [],
    }));
    const round = insertNewRound(dir, state, target.pointer, roundId, summary, now, comments, frozen.refs);
    if (targetPointer === undefined) writeRangeFile(dir, target.pointer, target.file);
    for (const entry of matching) {
      entry.file.drafts = [];
      writeRangeFile(dir, entry.pointer, entry.file);
    }
    writeStateToDir(dir, state);
    return round;
  });
}

function validateOptionalSummary(value: unknown): string {
  if (typeof value !== 'string') throw new ReviewError(Code.ReviewInvalidOperation, 'round summary must be a string');
  const trimmed = value.trim();
  if (trimmed.length > MAX_SUMMARY_LENGTH) {
    throw new ReviewError(
      Code.ReviewInvalidOperation,
      `round summary must be at most ${MAX_SUMMARY_LENGTH} characters`,
    );
  }
  return trimmed;
}

export function listRounds(root: string): ReviewRound[] {
  const dir = reviewStoreDir(root);
  const state = loadStateFromDir(dir);
  return state.rounds.map((pointer) => loadRound(dir, pointer));
}

export function getRound(root: string, roundId: string): ReviewRound {
  const dir = reviewStoreDir(root);
  const state = loadStateFromDir(dir);
  const pointer = state.rounds.find((item) => item.id === roundId);
  if (pointer === undefined) throw new ReviewError(Code.ReviewRoundNotFound, `review round not found: ${roundId}`);
  return loadRound(dir, pointer);
}

function isClaimable(round: StoredReviewRound, now: number): boolean {
  if (round.status === 'submitted') return true;
  if (round.status !== 'claimed') return false;
  return round.claimed === undefined || Date.parse(round.claimed.leaseUntil) <= now;
}

function findClaimable(
  dir: string,
  state: ReviewStoreState,
  now: number,
): { pointer: ReviewRoundPointer; stored: StoredReviewRound } | undefined {
  for (const pointer of state.rounds) {
    const stored = loadStoredRound(dir, pointer);
    if (isClaimable(stored, now)) return { pointer, stored };
  }
  return undefined;
}

export interface ClaimNextOptions {
  agent?: string;
  waitMs?: number;
}

function claimFromDir(root: string, dir: string, agent: string): ReviewRound | undefined {
  const state = loadStateFromDir(dir);
  if (findClaimable(dir, state, Date.now()) === undefined) return undefined;
  return withStoreLock(dir, () => {
    const current = loadStateFromDir(dir);
    const now = Date.now();
    const candidate = findClaimable(dir, current, now);
    if (candidate === undefined) return undefined;
    const at = new Date(now).toISOString();
    candidate.stored.status = 'claimed';
    candidate.stored.claimed = { by: agent, at, leaseUntil: new Date(now + CLAIM_LEASE_MS).toISOString() };
    writeStoredRound(dir, candidate.pointer, candidate.stored);
    return toLogicalRound(dir, candidate.pointer, candidate.stored);
  });
}

function openStoreWatcher(dir: string, onChange: () => void): FSWatcher | null {
  try {
    const watcher = watch(dir, { persistent: false, recursive: true }, () => onChange());
    watcher.on('error', () => {
      try {
        watcher.close();
      } catch {
        // Ignore close failures.
      }
    });
    return watcher;
  } catch {
    // Fall back to a non-recursive directory watch; the bounded poll covers nested changes.
  }
  try {
    const watcher = watch(dir, { persistent: false }, () => onChange());
    watcher.on('error', () => {
      try {
        watcher.close();
      } catch {
        // Ignore close failures.
      }
    });
    return watcher;
  } catch {
    return null;
  }
}

export async function claimNextRound(root: string, options: ClaimNextOptions = {}): Promise<ReviewRound | null> {
  const dir = reviewStoreDir(root);
  const agent = options.agent?.trim() || 'agent';
  const waitMs = Math.max(0, options.waitMs ?? 0);

  const immediate = claimFromDir(root, dir, agent);
  if (immediate !== undefined) return immediate;
  if (waitMs === 0) return null;
  const deadline = Date.now() + waitMs;

  return await new Promise<ReviewRound | null>((resolvePromise, rejectPromise) => {
    let watcher: FSWatcher | null = null;
    const timers: { fallback?: NodeJS.Timeout; deadline?: NodeJS.Timeout; debounce?: NodeJS.Timeout } = {};
    let settled = false;

    const finish = (round: ReviewRound | null, error?: unknown): void => {
      if (settled) return;
      settled = true;
      watcher?.close();
      watcher = null;
      if (timers.fallback !== undefined) clearInterval(timers.fallback);
      if (timers.deadline !== undefined) clearTimeout(timers.deadline);
      if (timers.debounce !== undefined) clearTimeout(timers.debounce);
      if (error !== undefined) rejectPromise(error);
      else resolvePromise(round);
    };

    const attempt = (): void => {
      if (settled) return;
      try {
        const round = claimFromDir(root, dir, agent);
        if (round !== undefined) {
          finish(round);
          return;
        }
      } catch (err) {
        finish(null, err);
        return;
      }
      if (Date.now() >= deadline) finish(null);
    };

    const scheduleAttempt = (): void => {
      if (settled || timers.debounce !== undefined) return;
      timers.debounce = setTimeout(() => {
        timers.debounce = undefined;
        attempt();
      }, 15);
    };

    try {
      mkdirSync(dir, { recursive: true });
      watcher = openStoreWatcher(dir, scheduleAttempt);
    } catch {
      // Filesystems without fs.watch support still fall back to the bounded poll below.
    }

    timers.fallback = setInterval(attempt, WAIT_FALLBACK_MS);
    timers.deadline = setTimeout(attempt, Math.max(0, deadline - Date.now()));
  });
}

function findStoredComment(
  dir: string,
  state: ReviewStoreState,
  commentId: string,
  roundId?: string,
): { pointer: ReviewRoundPointer; stored: StoredReviewRound; comment: ReviewComment } {
  for (const pointer of state.rounds) {
    if (roundId !== undefined && pointer.id !== roundId) continue;
    const stored = loadStoredRound(dir, pointer);
    const comment = stored.comments.find((item) => item.id === commentId);
    if (comment !== undefined) return { pointer, stored, comment };
  }
  throw new ReviewError(Code.ReviewCommentNotFound, `review comment not found: ${commentId}`);
}

function recomputeRoundStatus(round: StoredReviewRound): void {
  const statuses = round.comments.map((comment) => comment.status);
  if (statuses.length > 0 && statuses.every((status) => status === 'resolved')) {
    round.status = 'closed';
    return;
  }
  if (statuses.every((status) => status === 'replied' || status === 'resolved')) {
    round.status = 'replied';
    return;
  }
  if (statuses.some((status) => status === 'submitted' || status === 'reopened') && round.status === 'closed') {
    round.status = 'submitted';
  }
}

export interface ReplyInput {
  commentId: unknown;
  outcome: unknown;
  summary: unknown;
  changedFiles?: unknown;
  changedCases?: unknown;
  author?: unknown;
}

export interface ReplyResult {
  round: ReviewRound;
  comment: ReviewComment;
  reply: ReviewReply;
}

export function addReply(root: string, input: ReplyInput): ReplyResult {
  if (typeof input.commentId !== 'string' || input.commentId.trim() === '') {
    throw new ReviewError(Code.ReviewInvalidOperation, 'comment id is required');
  }
  const commentId = input.commentId.trim();
  if (input.outcome !== 'addressed' && input.outcome !== 'needs-info' && input.outcome !== 'declined') {
    throw new ReviewError(
      Code.ReviewInvalidOperation,
      `invalid reply outcome: ${String(input.outcome)} (expected addressed, needs-info, or declined)`,
    );
  }
  const outcome = input.outcome;
  const summary = validateText(input.summary, 'reply summary', MAX_SUMMARY_LENGTH);
  const changedFiles = validateStringList(input.changedFiles, 'changedFiles');
  const changedCases = validateStringList(input.changedCases, 'changedCases');
  const author = typeof input.author === 'string' && input.author.trim() !== '' ? input.author.trim() : 'agent';
  const dir = reviewStoreDir(root);

  return withStoreLock(dir, () => {
    const state = loadStateFromDir(dir);
    const located = findStoredComment(dir, state, commentId);
    const { pointer, stored, comment } = located;
    if (stored.status === 'closed') {
      throw new ReviewError(
        Code.ReviewInvalidOperation,
        `round ${stored.id} is closed; ask a human to reopen the comment before replying`,
      );
    }
    if (comment.status === 'resolved') {
      throw new ReviewError(
        Code.ReviewInvalidOperation,
        `comment ${comment.id} is already resolved; ask a human to reopen it before replying`,
      );
    }
    const taken = collectRoundIds(dir, state);
    const reply: ReviewReply = {
      id: newId('p', taken),
      author,
      createdAt: new Date().toISOString(),
      outcome,
      summary,
      changedFiles,
      changedCases,
    };
    comment.replies.push(reply);
    comment.status = 'replied';
    recomputeRoundStatus(stored);
    writeStoredRound(dir, pointer, stored);
    return { round: toLogicalRound(dir, pointer, stored), comment, reply };
  });
}

export type ConfirmAction = 'resolve' | 'reopen';

export interface ConfirmCommentInput {
  commentId: unknown;
  roundId?: unknown;
  action: unknown;
}

export interface ConfirmResult {
  round: ReviewRound;
  comment: ReviewComment;
}

export function confirmComment(root: string, input: ConfirmCommentInput): ConfirmResult {
  if (typeof input.commentId !== 'string' || input.commentId.trim() === '') {
    throw new ReviewError(Code.ReviewInvalidOperation, 'comment id is required');
  }
  const commentId = input.commentId.trim();
  if (input.action !== 'resolve' && input.action !== 'reopen') {
    throw new ReviewError(Code.ReviewInvalidOperation, `invalid confirmation action: ${String(input.action)}`);
  }
  const action: ConfirmAction = input.action;
  const roundId = typeof input.roundId === 'string' && input.roundId.trim() !== '' ? input.roundId.trim() : undefined;
  const dir = reviewStoreDir(root);

  return withStoreLock(dir, () => {
    const state = loadStateFromDir(dir);
    const { pointer, stored, comment } = findStoredComment(dir, state, commentId, roundId);
    const now = new Date().toISOString();
    if (action === 'resolve') {
      if (comment.status === 'resolved') return { round: toLogicalRound(dir, pointer, stored), comment };
      comment.status = 'resolved';
      comment.resolvedAt = now;
      recomputeRoundStatus(stored);
      writeStoredRound(dir, pointer, stored);
      return { round: toLogicalRound(dir, pointer, stored), comment };
    }

    comment.status = 'reopened';
    comment.reopenedAt = now;
    delete comment.resolvedAt;
    stored.status = 'submitted';
    delete stored.claimed;
    writeStoredRound(dir, pointer, stored);
    return { round: toLogicalRound(dir, pointer, stored), comment };
  });
}

export function exportFeedback(root: string): ReviewFeedbackRecord[] {
  const dir = reviewStoreDir(root);
  const state = loadStateFromDir(dir);
  const records: ReviewFeedbackRecord[] = [];
  for (const pointer of state.rounds) {
    const round = loadRound(dir, pointer);
    for (const comment of round.comments) {
      records.push({
        schema: REVIEW_FEEDBACK_SCHEMA,
        roundId: round.id,
        roundStatus: round.status,
        range: round.range,
        rangeKey: round.rangeKey,
        baseSnapshot: round.baseSnapshot,
        headSnapshot: round.headSnapshot,
        baseRevision: round.baseRevision,
        headRevision: round.headRevision,
        submittedAt: round.createdAt,
        roundSummary: round.summary,
        commentId: comment.id,
        author: comment.author,
        createdAt: comment.createdAt,
        body: comment.body,
        ...(comment.category === undefined ? {} : { category: comment.category }),
        ...(comment.severity === undefined ? {} : { severity: comment.severity }),
        anchor: comment.anchor,
        anchorStatus: comment.anchorStatus,
        commentStatus: comment.status,
        replies: comment.replies,
        ...(comment.resolvedAt === undefined ? {} : { resolvedAt: comment.resolvedAt }),
        ...(comment.reopenedAt === undefined ? {} : { reopenedAt: comment.reopenedAt }),
        changes: round.changes,
      });
    }
  }
  for (const record of records) {
    assertSchema('review-feedback', record, `review feedback record ${record.commentId}`);
  }
  return records;
}

export function serializeFeedbackJsonl(records: readonly ReviewFeedbackRecord[]): string {
  if (records.length === 0) return '';
  return `${records.map((record) => JSON.stringify(record)).join('\n')}\n`;
}

export function reviewStoreFilePath(root: string): string {
  return join(reviewStoreDir(root), STORE_FILENAME);
}
