/**
 * Canonical formatter.
 *
 * Single goal: make changes without semantic difference produce no diff.
 * Field order is fixed, tags are sorted, indentation and line breaks are
 * unified, so every line of diff seen in review is a real difference.
 *
 * Safety constraint: after formatting, the output must be re-parsed and
 * compared value-by-value against the original data; on any mismatch, the
 * change is discarded. A formatter must never corrupt data.
 */

import { isDeepStrictEqual } from 'node:util';
import { isMap, isScalar, isSeq } from 'yaml';
import type { Document, Node, Pair } from 'yaml';
import { Code, type Diagnostic } from './diagnostics.ts';
import { parseProfile } from './profile.ts';

const CASE_FIELD_ORDER = [
  'schema',
  'id',
  'title',
  'status',
  'priority',
  'owner',
  'tags',
  'description',
  'preconditions',
  'steps',
  'meta',
] as const;

const STEP_FIELD_ORDER = ['action', 'expect', 'note'] as const;

const STRINGIFY_OPTIONS = {
  indent: 2,
  /** Disable line wrapping: output must not depend on line width, otherwise diffs jitter with editor settings */
  lineWidth: 0,
  /** Use block scalars for multi-line text so review can read line by line */
  blockQuote: true,
} as const;

export interface FormatResult {
  text: string;
  changed: boolean;
  diagnostics: Diagnostic[];
}

function reorderMap(map: unknown, order: readonly string[]): void {
  if (!isMap(map)) return;
  const rank = new Map(order.map((key, index) => [key, index]));
  const items = map.items as Pair<Node, Node>[];
  const indexed = items.map((pair, index) => ({ pair, index }));
  indexed.sort((a, b) => {
    const ka = isScalar(a.pair.key) ? String(a.pair.key.value) : '';
    const kb = isScalar(b.pair.key) ? String(b.pair.key.value) : '';
    const ra = rank.get(ka) ?? order.length;
    const rb = rank.get(kb) ?? order.length;
    return ra - rb || a.index - b.index;
  });
  map.items = indexed.map((entry) => entry.pair);
}

function sortTags(doc: Document.Parsed): void {
  const contents = doc.contents;
  if (!isMap(contents)) return;
  const pair = contents.items.find((p) => isScalar(p.key) && String(p.key.value) === 'tags');
  const seq = pair?.value;
  if (!isSeq(seq)) return;
  if (!seq.items.every((item) => isScalar(item))) return;
  seq.items = [...seq.items].sort((a, b) =>
    String((a as { value: unknown }).value).localeCompare(String((b as { value: unknown }).value)),
  );
}

function reorderSteps(doc: Document.Parsed): void {
  const contents = doc.contents;
  if (!isMap(contents)) return;
  const pair = contents.items.find((p) => isScalar(p.key) && String(p.key.value) === 'steps');
  const seq = pair?.value;
  if (!isSeq(seq)) return;
  for (const item of seq.items) reorderMap(item, STEP_FIELD_ORDER);
}

/** Normalize to block style: mixing flow ([a, b]) and block styles creates diffs unrelated to semantics */
function forceBlockStyle(node: unknown): void {
  if (isMap(node)) {
    node.flow = false;
    for (const pair of node.items) {
      forceBlockStyle(pair.key);
      forceBlockStyle(pair.value);
    }
  } else if (isSeq(node)) {
    node.flow = false;
    for (const item of node.items) forceBlockStyle(item);
  }
}

function expectedAfterFormat(data: unknown): unknown {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  const clone = { ...(data as Record<string, unknown>) };
  const tags = clone['tags'];
  if (Array.isArray(tags) && tags.every((t) => typeof t === 'string')) {
    clone['tags'] = [...(tags as string[])].sort((a, b) => a.localeCompare(b));
  }
  return clone;
}

/** Compute canonical text; leaves the content untouched when parsing fails or the round-trip check fails */
export function formatSource(source: string, file: string): FormatResult {
  const parsed = parseProfile(source, file);
  if (!parsed.doc) {
    return { text: source, changed: false, diagnostics: [...parsed.diagnostics] };
  }

  forceBlockStyle(parsed.doc.contents);
  reorderMap(parsed.doc.contents, CASE_FIELD_ORDER);
  reorderSteps(parsed.doc);
  sortTags(parsed.doc);

  let text = parsed.doc.toString(STRINGIFY_OPTIONS);
  if (!text.endsWith('\n')) text += '\n';

  const reparsed = parseProfile(text, file);
  if (!reparsed.doc) {
    return {
      text: source,
      changed: false,
      diagnostics: [
        {
          code: Code.FormatRoundTrip,
          severity: 'error',
          message: 'Formatted output failed profile parsing; change discarded',
          file,
          hint: 'This is a tool bug; please report it with the original file. File content is unchanged',
        },
      ],
    };
  }

  if (!isDeepStrictEqual(reparsed.data, expectedAfterFormat(parsed.data))) {
    return {
      text: source,
      changed: false,
      diagnostics: [
        {
          code: Code.FormatRoundTrip,
          severity: 'error',
          message: 'Format round-trip check failed: output differs from original data; change discarded',
          file,
          hint: 'This is a tool bug; please report it with the original file. File content is unchanged',
        },
      ],
    };
  }

  return { text, changed: text !== source, diagnostics: [] };
}
