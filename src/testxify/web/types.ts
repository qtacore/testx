export interface IndexedDirectory {
  path: string;
  title?: string;
  description?: string;
  cases: string[];
  dirs: string[];
}

export interface RepoIndex {
  schema: string;
  /** Only present when the index was built by the local server */
  rootName?: string;
  dirs: Record<string, IndexedDirectory>;
}

export type CaseData = Record<string, unknown>;

export type CaseStatus = 'idle' | 'loading' | 'loaded' | 'error';

export interface CaseEntry {
  file: string;
  status: CaseStatus;
  data: CaseData | null;
  error: string | null;
}

export interface Filters {
  search: string;
  tag: string;
  priority: string;
  status: string;
}

export interface CaseRef {
  id?: string;
  file: string;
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
  file: string;
  fromFile?: string;
  fields: FieldChange[];
  tags: TagDiff;
  steps: StepChange[];
}

export interface DiffCaseRef extends CaseRef {
  /** Parsed case data: head for added/format-only entries, base for removed entries */
  data?: CaseData;
}

export interface DiffCaseChange extends CaseDiff {
  /** Parsed case data at the base revision */
  base?: CaseData;
  /** Parsed case data at the head revision */
  head?: CaseData;
}

export interface DiffDirMetaChange {
  /** POSIX directory path; '' for the repository root */
  dir: string;
  /** POSIX path of the `.testx.yaml` metadata file */
  file: string;
  kind: 'added' | 'removed' | 'modified' | 'formatOnly';
  fields: FieldChange[];
  /** Parsed metadata data: head for added/format-only, base for removed */
  data?: CaseData;
  /** Parsed metadata at the base revision for modified entries */
  base?: CaseData;
  /** Parsed metadata at the head revision for modified entries */
  head?: CaseData;
}

export interface DiffResponse {
  ok: boolean;
  error?: string;
  base: string;
  head: string;
  rangeKey?: string;
  baseSnapshot?: string;
  headSnapshot?: string;
  baseRevision?: string;
  headRevision?: string;
  added?: DiffCaseRef[];
  removed?: DiffCaseRef[];
  modified?: DiffCaseChange[];
  formatOnly?: DiffCaseRef[];
  dirMetas?: DiffDirMetaChange[];
}

export type View = 'browse' | 'review' | 'issues';

export type DiffState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'loaded'; payload: DiffResponse }
  | { status: 'error'; message: string };

export type ReviewAnchorKind = 'case' | 'field' | 'tag' | 'step' | 'dir' | 'round';
export type ReviewReplyOutcome = 'addressed' | 'needs-info' | 'declined';

export interface ReviewAnchor {
  kind: ReviewAnchorKind;
  file: string;
  dir?: string;
  caseId?: string;
  field?: string;
  tag?: string;
  stepIndex?: number;
  stepField?: string;
  side?: 'base' | 'head';
  quote?: string;
}

export interface ReviewDraft {
  id: string;
  range: string;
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

export type ReviewCommentStatus = 'submitted' | 'replied' | 'resolved' | 'reopened';
export type ReviewRoundStatus = 'submitted' | 'claimed' | 'replied' | 'closed';
export type ReviewAnchorStatus = 'valid' | 'changed' | 'relocated' | 'outdated';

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

export interface ReviewRound {
  id: string;
  schema: string;
  range: string;
  rangeKey: string;
  baseSnapshot: string;
  headSnapshot: string;
  baseRevision: string;
  headRevision: string;
  summary: string;
  createdAt: string;
  status: ReviewRoundStatus;
  claimed?: { by: string; at: string; leaseUntil: string };
  comments: ReviewComment[];
  changes: { kind: string; file: string; id?: string; fromFile?: string }[];
}

export interface ReviewState {
  ok: boolean;
  enabled: boolean;
  token?: string;
  rangeKey?: string;
  drafts: ReviewDraft[];
  rounds: ReviewRound[];
  historyDrafts?: ReviewDraft[];
  historyRounds?: ReviewRound[];
  error?: string;
  code?: string;
}
