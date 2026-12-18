/**
 * Case id generation and validation.
 *
 * The id is an immutable identity generated as a UUID: a path is only a
 * storage location, so moving or renaming a file does not change the id.
 * Plans, requirement links, and review records can therefore reference it
 * stably.
 */

import { randomUUID } from 'node:crypto';

export const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function generateId(): string {
  return randomUUID();
}

export function isValidId(value: unknown): value is string {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

/** Generate a file-name slug from the title; returns an empty string when the title has no ASCII alphanumerics, so callers fall back to the id */
export function slugify(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
}
