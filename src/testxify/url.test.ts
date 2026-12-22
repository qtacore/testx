import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildRouteUrl, readRoute } from './web/url.ts';

describe('testxify URL routing', () => {
  it('reads the view and diff range from the query string', () => {
    assert.deepEqual(readRoute('?view=review&range=HEAD..INDEX&lang=zh-CN', true), {
      view: 'review',
      range: 'HEAD..INDEX',
    });
    assert.deepEqual(readRoute('?view=review', true), { view: 'review', range: null });
    assert.deepEqual(readRoute('?view=browse&range=main..HEAD', true), { view: 'browse', range: 'main..HEAD' });
    assert.deepEqual(readRoute('?view=review&range=%20%20', true), { view: 'review', range: null });
    assert.deepEqual(readRoute('?view=issues&range=HEAD..INDEX', true), {
      view: 'issues',
      range: 'HEAD..INDEX',
    });
    assert.deepEqual(readRoute('?view=review&range=HEAD..WORKTREE', false), {
      view: 'browse',
      range: 'HEAD..WORKTREE',
    });
    assert.deepEqual(readRoute('?view=issues&range=HEAD..WORKTREE', false), {
      view: 'browse',
      range: 'HEAD..WORKTREE',
    });
  });

  it('builds URLs that preserve unrelated parameters and the hash', () => {
    assert.equal(
      buildRouteUrl('http://localhost:4173/?lang=zh-CN', 'review', 'HEAD..WORKTREE'),
      '/?lang=zh-CN&view=review&range=HEAD..WORKTREE',
    );
    assert.equal(
      buildRouteUrl('http://localhost:4173/?view=review&range=HEAD..INDEX&lang=en#top', 'review', 'INDEX..WORKTREE'),
      '/?view=review&range=INDEX..WORKTREE&lang=en#top',
    );
    assert.equal(
      buildRouteUrl('http://localhost:4173/?view=review&range=HEAD..INDEX&lang=en', 'browse', 'HEAD..INDEX'),
      '/?lang=en',
    );
    assert.equal(buildRouteUrl('http://localhost:4173/?lang=en', 'review', '  '), '/?lang=en&view=review');
    assert.equal(
      buildRouteUrl('http://localhost:4173/?view=review&range=HEAD..INDEX', 'review', 'HEAD~1..HEAD'),
      '/?view=review&range=HEAD~1..HEAD',
    );
    assert.equal(
      buildRouteUrl('http://localhost:4173/?view=review&range=HEAD..INDEX&lang=en', 'issues', 'HEAD..INDEX'),
      '/?view=issues&range=HEAD..INDEX&lang=en',
    );
    assert.equal(
      buildRouteUrl('http://localhost:4173/?view=issues&range=HEAD..INDEX&lang=en', 'browse', 'HEAD..INDEX'),
      '/?lang=en',
    );
  });
});
