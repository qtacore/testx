import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { commentActions } from './web/review-actions.ts';

describe('testxify review comment actions', () => {
  it('offers Resolve for submitted comments so humans can confirm a fix before an agent reply', () => {
    assert.deepEqual(commentActions('submitted'), ['resolve']);
  });

  it('offers Resolve and Reopen for replied comments', () => {
    assert.deepEqual(commentActions('replied'), ['resolve', 'reopen']);
  });

  it('offers Reopen for resolved comments and Resolve for reopened comments', () => {
    assert.deepEqual(commentActions('resolved'), ['reopen']);
    assert.deepEqual(commentActions('reopened'), ['resolve']);
  });
});
