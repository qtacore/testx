/**
 * Diagnostic model.
 *
 * Error codes are a stable contract: AI agents and toolchains rely on them
 * for branching decisions, so codes may only be added, never changed; retired
 * codes stay reserved and are never reused.
 */

export type Severity = 'error' | 'warning';

export interface Diagnostic {
  /** Stable error code, e.g. TX101 */
  code: string;
  severity: Severity;
  message: string;
  /** POSIX path relative to the repository root */
  file: string;
  /** JSON Pointer to the location in the document, e.g. /steps/0/action; empty or omitted for file-level issues */
  path?: string;
  line?: number;
  col?: number;
  /** Fix suggestion for agents and humans */
  hint?: string;
}

export const Code = {
  /** Failed to read file */
  ReadFailed: 'TX001',
  /** YAML syntax error (including tab indentation) */
  YamlSyntax: 'TX002',
  /** File contains multiple YAML documents */
  MultiDocument: 'TX003',
  /** Anchor or alias used */
  AnchorOrAlias: 'TX004',
  /** Explicit tag used */
  ExplicitTag: 'TX005',
  /** Duplicate key found */
  DuplicateKey: 'TX006',
  /** Root node is not a mapping */
  RootNotMapping: 'TX007',
  /** File is empty */
  EmptyFile: 'TX008',
  /** Retired (reserved): config@1 was merged into directory .testx.yaml metadata (TX011) */
  ConfigInvalid: 'TX010',
  /** Invalid .testx.yaml directory metadata or config */
  DirMetaInvalid: 'TX011',

  /** schema: other constraint violated */
  SchemaOther: 'TX100',
  /** schema: missing required field */
  SchemaRequired: 'TX101',
  /** schema: undefined field */
  SchemaUnknownField: 'TX102',
  /** schema: type mismatch */
  SchemaType: 'TX103',
  /** schema: value not in enum */
  SchemaEnum: 'TX104',
  /** schema: value must be a constant */
  SchemaConst: 'TX105',
  /** schema: string pattern mismatch */
  SchemaPattern: 'TX106',
  /** schema: count or length constraint violated */
  SchemaConstraint: 'TX107',
  /** schema: invalid meta key name */
  SchemaPropertyName: 'TX108',

  /** Retired (reserved): duplicate step ids are no longer possible; steps have no id */
  DuplicateStepId: 'TX201',
  /** Duplicate case id within the repository */
  DuplicateCaseId: 'TX202',
  /** Case has no assertions */
  NoExpectation: 'TX203',
  /** Field has leading or trailing whitespace */
  SurroundingWhitespace: 'TX204',
  /** File name violates naming convention */
  FileNameConvention: 'TX205',
  /** Placeholder content left */
  PlaceholderLeft: 'TX206',

  /** meta namespace used in a case is not declared in any applicable .testx.yaml */
  UndeclaredMetaNamespace: 'TX301',
  /** meta value does not match its namespace schema */
  MetaValueInvalid: 'TX302',

  /** Review store unreadable or corrupt */
  ReviewStore: 'TX401',
  /** Review requires a Git repository */
  ReviewNotGit: 'TX402',
  /** Review round not found */
  ReviewRoundNotFound: 'TX403',
  /** Review comment or draft not found */
  ReviewCommentNotFound: 'TX404',
  /** Invalid review operation or state */
  ReviewInvalidOperation: 'TX405',
  /** Review claim conflict or store busy */
  ReviewClaimConflict: 'TX406',
  /** Review range or diff unavailable */
  ReviewRangeUnavailable: 'TX407',

  /** Format round-trip check failed */
  FormatRoundTrip: 'TX901',
  /** File is not canonically formatted */
  FormatNotCanonical: 'TX902',
} as const;

export function sortDiagnostics(list: readonly Diagnostic[]): Diagnostic[] {
  return [...list].sort(
    (a, b) =>
      a.file.localeCompare(b.file) ||
      (a.line ?? 0) - (b.line ?? 0) ||
      (a.col ?? 0) - (b.col ?? 0) ||
      a.code.localeCompare(b.code) ||
      a.message.localeCompare(b.message),
  );
}

export function countBySeverity(list: readonly Diagnostic[]): { errors: number; warnings: number } {
  let errors = 0;
  let warnings = 0;
  for (const d of list) {
    if (d.severity === 'error') errors += 1;
    else warnings += 1;
  }
  return { errors, warnings };
}

export function renderText(list: readonly Diagnostic[]): string {
  return list
    .map((d) => {
      const at = d.line === undefined ? d.file : `${d.file}:${d.line}:${d.col ?? 1}`;
      const head = `${at}  ${d.severity}  ${d.code}  ${d.message}`;
      const path = d.path ? `  (${d.path})` : '';
      const hint = d.hint ? `\n    hint: ${d.hint}` : '';
      return `${head}${path}${hint}`;
    })
    .join('\n');
}
