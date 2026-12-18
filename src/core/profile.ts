/**
 * TestX YAML Profile -- a strict subset of YAML 1.2.
 *
 * Only allows "one document, one mapping, no anchors, no explicit tags,
 * unique keys". Only then can case files be safely field-merged and
 * semantically diffed: any implicit reference or type magic makes merge
 * results across branches unpredictable.
 */

import { LineCounter, isAlias, isMap, isScalar, isSeq, parseAllDocuments } from 'yaml';
import type { Document, Node, Range } from 'yaml';
import { Code, type Diagnostic } from './diagnostics.ts';

export interface ProfileParse {
  /** Parsed document AST when parsing succeeds with no violations; otherwise null */
  doc: Document.Parsed | null;
  /** JS value for the document; undefined on parse failure */
  data: unknown;
  lineCounter: LineCounter;
  diagnostics: Diagnostic[];
}

const PARSE_OPTIONS = {
  prettyErrors: false,
  uniqueKeys: true,
  version: '1.2',
} as const;

export function escapePointer(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

function positionOf(
  lineCounter: LineCounter,
  range: Range | undefined | null,
): { line: number; col: number } | undefined {
  if (!range) return undefined;
  const pos = lineCounter.linePos(range[0]);
  return { line: pos.line, col: pos.col };
}

export function parseProfile(source: string, file: string): ProfileParse {
  const lineCounter = new LineCounter();
  const diagnostics: Diagnostic[] = [];
  const docs = parseAllDocuments(source, { ...PARSE_OPTIONS, lineCounter });

  for (const doc of docs) {
    for (const err of doc.errors) {
      const pos = lineCounter.linePos(err.pos[0]);
      const isDuplicateKey = err.code === 'DUPLICATE_KEY';
      diagnostics.push({
        code: isDuplicateKey ? Code.DuplicateKey : Code.YamlSyntax,
        severity: 'error',
        message: `${isDuplicateKey ? 'Duplicate key' : 'YAML syntax error'}: ${err.message.split('\n')[0] ?? err.message}`,
        file,
        line: pos.line,
        col: pos.col,
        hint: isDuplicateKey
          ? 'Duplicate keys make merge results depend on parse order; keep only one'
          : 'TestX only accepts a strict YAML 1.2 subset; indent with spaces, not tabs',
      });
    }
  }
  if (diagnostics.length > 0) {
    return { doc: null, data: undefined, lineCounter, diagnostics };
  }

  if (docs.length === 0) {
    diagnostics.push({
      code: Code.EmptyFile,
      severity: 'error',
      message: 'File is empty; missing case definition',
      file,
      hint: 'A .testx.yaml file defines exactly one case',
    });
    return { doc: null, data: undefined, lineCounter, diagnostics };
  }

  if (docs.length > 1) {
    const second = docs[1];
    const pos = second?.range ? lineCounter.linePos(second.range[0]) : undefined;
    diagnostics.push({
      code: Code.MultiDocument,
      severity: 'error',
      message: `File contains ${docs.length} YAML documents; TestX allows only one`,
      file,
      line: pos?.line,
      col: pos?.col,
      hint: 'One case per file; split the remaining documents into their own .testx.yaml files',
    });
    return { doc: null, data: undefined, lineCounter, diagnostics };
  }

  const doc = docs[0]!;
  const contents = doc.contents;

  if (contents === null || contents === undefined) {
    diagnostics.push({
      code: Code.EmptyFile,
      severity: 'error',
      message: 'File is empty; missing case definition',
      file,
    });
    return { doc: null, data: undefined, lineCounter, diagnostics };
  }

  collectProfileViolations(contents, lineCounter, file, diagnostics);
  if (diagnostics.length > 0) {
    return { doc: null, data: undefined, lineCounter, diagnostics };
  }

  if (!isMap(contents)) {
    const pos = positionOf(lineCounter, contents.range);
    diagnostics.push({
      code: Code.RootNotMapping,
      severity: 'error',
      message: 'Root node must be a mapping (key: value)',
      file,
      line: pos?.line,
      col: pos?.col,
      hint: 'The top level of a case file should contain schema / id / title / steps and other fields',
    });
    return { doc: null, data: undefined, lineCounter, diagnostics };
  }

  return { doc, data: doc.toJS(), lineCounter, diagnostics };
}

function collectProfileViolations(root: Node, lineCounter: LineCounter, file: string, out: Diagnostic[]): void {
  const visit = (node: unknown, path: string): void => {
    if (node === null || node === undefined) return;

    if (isAlias(node)) {
      const pos = positionOf(lineCounter, node.range);
      out.push({
        code: Code.AnchorOrAlias,
        severity: 'error',
        message: 'Aliases (*anchor) are not allowed',
        file,
        path,
        line: pos?.line,
        col: pos?.col,
        hint: 'Aliases make a file non-self-contained and merge targets ambiguous; write the value inline instead',
      });
      return;
    }

    if (isMap(node) || isSeq(node) || isScalar(node)) {
      if (node.anchor) {
        const pos = positionOf(lineCounter, node.range);
        out.push({
          code: Code.AnchorOrAlias,
          severity: 'error',
          message: `Anchors (&${node.anchor}) are not allowed`,
          file,
          path,
          line: pos?.line,
          col: pos?.col,
          hint: 'Anchors/aliases break predictable field-level merges; write the value inline instead',
        });
      }
      if (node.tag) {
        const pos = positionOf(lineCounter, node.range);
        out.push({
          code: Code.ExplicitTag,
          severity: 'error',
          message: `Explicit tags (${node.tag}) are not allowed`,
          file,
          path,
          line: pos?.line,
          col: pos?.col,
          hint: 'Value types are validated by JSON Schema; tags are unnecessary and disallowed; quote strings when needed',
        });
      }
    }

    if (isMap(node)) {
      for (const pair of node.items) {
        const key = isScalar(pair.key) ? String(pair.key.value) : '';
        visit(pair.key, path);
        visit(pair.value, `${path}/${escapePointer(key)}`);
      }
    } else if (isSeq(node)) {
      node.items.forEach((item, index) => visit(item, `${path}/${index}`));
    }
  };

  visit(root, '');
}
