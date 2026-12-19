import type { DiffResponse } from '../types.ts';

export interface DiffResult {
  /** HTTP status of the diff request */
  status: number;
  /** Parsed response body, or null when the body is not JSON */
  payload: DiffResponse | null;
}

/** Raised when a data source request fails with a non-OK HTTP status. */
export class SourceError extends Error {
  readonly status: number;

  constructor(status: number, serverMessage: string | null) {
    super(serverMessage ?? `HTTP ${status}`);
    this.name = 'SourceError';
    this.status = status;
  }
}
