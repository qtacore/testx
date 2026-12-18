/**
 * JSON Pointer -> AST node location.
 *
 * Schema and semantic validation produce data paths (JSON Pointers);
 * this module maps them back to YAML AST positions so diagnostics carry
 * line and column numbers, letting humans and agents jump straight to the
 * offending line.
 */

import { isMap, isScalar, isSeq } from 'yaml';
import type { Document, Node, Pair, Range } from 'yaml';

function unescapeSegment(segment: string): string {
  return segment.replace(/~1/g, '/').replace(/~0/g, '~');
}

function segmentsOf(pointer: string): string[] {
  if (pointer === '') return [];
  return pointer.split('/').slice(1).map(unescapeSegment);
}

interface Resolved {
  /** Node the pointer resolves to; undefined when the path does not exist */
  node: Node | undefined;
  /** Pair at the last hop, allowing fallback to the parent when a field is missing */
  pair: Pair<Node, Node> | undefined;
  /** Parent container node */
  parent: Node | undefined;
}

function resolve(doc: Document.Parsed, pointer: string): Resolved {
  let parent: Node | undefined = (doc.contents ?? undefined) as Node | undefined;
  let pair: Pair<Node, Node> | undefined;
  let node: Node | undefined = parent;

  for (const segment of segmentsOf(pointer)) {
    if (isMap(node)) {
      const items = node.items as Pair<Node, Node>[];
      const found = items.find((p) => isScalar(p.key) && String(p.key.value) === segment);
      parent = node as Node;
      pair = found;
      node = (found?.value ?? undefined) as Node | undefined;
    } else if (isSeq(node)) {
      const items = node.items as Node[];
      const index = Number(segment);
      parent = node as Node;
      pair = undefined;
      node = Number.isInteger(index) ? items[index] : undefined;
    } else {
      return { node: undefined, pair: undefined, parent };
    }
    if (node === undefined || node === null) {
      return { node: undefined, pair, parent };
    }
  }

  return { node, pair, parent };
}

/** Position of the value node referenced by the pointer; falls back to the parent when the path does not exist */
export function rangeAt(doc: Document.Parsed, pointer: string): Range | undefined {
  const { node, parent } = resolve(doc, pointer);
  return node?.range ?? parent?.range ?? doc.contents?.range;
}

/** Position of the key node referenced by the pointer (for issues such as unknown fields that point at the key itself) */
export function keyRangeAt(doc: Document.Parsed, pointer: string): Range | undefined {
  const { pair, node, parent } = resolve(doc, pointer);
  return pair?.key?.range ?? node?.range ?? parent?.range ?? doc.contents?.range;
}
