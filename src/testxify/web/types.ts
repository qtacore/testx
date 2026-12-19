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

export interface DiffResponse {
  ok: boolean;
  error?: string;
  base: string;
  head: string;
  added?: DiffCaseRef[];
  removed?: DiffCaseRef[];
  modified?: DiffCaseChange[];
  formatOnly?: DiffCaseRef[];
}

export type View = 'browse' | 'review';

export type DiffState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'loaded'; payload: DiffResponse }
  | { status: 'error'; message: string };
