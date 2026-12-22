import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { Code } from '../core/diagnostics.ts';
import { getValidator } from '../core/schema.ts';
import { snapshotIdAtRev } from '../repo/git.ts';
import {
  addReply,
  claimNextRound,
  confirmComment,
  createDraft,
  deleteDraft,
  exportFeedback,
  getReviewState,
  getRound,
  listRounds,
  resolveAnchorStatus,
  resolveReviewRange,
  ReviewError,
  reviewStoreDir,
  submitRound,
  updateDraft,
  type ReviewChangeSnapshot,
} from './review.ts';

const CASE_ID = '991ed8ae-07fd-47f7-aaa0-5159454bae0b';
const ROOT_META = `schema: testx/dir@1
title: Review test repository
`;

function caseYaml(id: string, title: string): string {
  return `schema: testx/case@1
id: ${id}
title: ${title}
status: active
priority: P1
tags:
  - auth
steps:
  - action: Open /login
    expect: Show login form
`;
}

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')} failed:\n${result.stderr}`);
  return (result.stdout ?? '').trim();
}

function write(dir: string, rel: string, content: string): void {
  const target = join(dir, rel);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, 'utf8');
}

function workspace(dirs: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'testx-review-'));
  dirs.push(dir);
  write(dir, '.testx.yaml', ROOT_META);
  write(dir, 'cases/login.testx.yaml', caseYaml(CASE_ID, 'Login succeeds'));
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['config', 'user.name', 'TestX']);
  git(dir, ['config', 'user.email', 'testx@example.com']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'base']);
  write(dir, 'cases/login.testx.yaml', caseYaml(CASE_ID, 'Login succeeds with email'));
  return dir;
}

function expectReviewError(fn: () => unknown, code: string): void {
  assert.throws(fn, (err: unknown) => err instanceof ReviewError && err.code === code);
}

const RANGE_KEY = /^snap-v1-[0-9a-f]{64}\.\.snap-v1-[0-9a-f]{64}$/;

describe('review store', () => {
  const dirs: string[] = [];

  after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it('uses content-addressed snapshots for immutable rounds and keeps the store out of Git', () => {
    const dir = workspace(dirs);
    const range = 'HEAD..WORKTREE';
    const headSha = git(dir, ['rev-parse', 'HEAD']);
    const anchor = {
      kind: 'field' as const,
      file: 'cases/login.testx.yaml',
      caseId: CASE_ID,
      field: 'title',
      side: 'head' as const,
      quote: 'Login succeeds with email',
    };

    const draft = createDraft(dir, { range, anchor, body: 'Keep the original title?', category: 'expectation' });
    assert.match(draft.id, /^c-/);
    assert.match(draft.rangeKey, RANGE_KEY);
    const rangeKey = draft.rangeKey;
    assert.equal(getReviewState(dir, range).drafts.length, 1);
    assert.equal(getReviewState(dir, 'HEAD..INDEX').drafts.length, 0);

    const updated = updateDraft(dir, { id: draft.id, body: 'Keep the original title, please.', severity: 'medium' });
    assert.equal(updated.body, 'Keep the original title, please.');
    assert.equal(updated.severity, 'medium');

    const round = submitRound(dir, {
      range,
      rangeKey,
      summary: 'Please review the title change.',
    });
    assert.match(round.id, /^r-/);
    assert.equal(round.status, 'submitted');
    assert.equal(round.range, range);
    assert.equal(round.rangeKey, rangeKey);
    assert.equal(round.baseSnapshot, snapshotIdAtRev(dir, 'HEAD'));
    assert.equal(round.headSnapshot, snapshotIdAtRev(dir, 'WORKTREE'));
    assert.equal(round.baseRevision, headSha);
    assert.equal(round.headRevision, 'worktree');
    assert.equal(round.comments.length, 1);
    assert.equal(round.comments[0]!.status, 'submitted');
    assert.equal(round.comments[0]!.anchorStatus, 'valid');
    assert.equal(round.comments[0]!.body, 'Keep the original title, please.');
    assert.equal(round.comments[0]!.anchor.kind, 'field');
    assert.equal(round.changes.length, 1);
    assert.equal(round.changes[0]!.kind, 'modified');
    assert.equal((round.changes[0]!.head as Record<string, unknown>)['title'], 'Login succeeds with email');

    const state = getReviewState(dir, range);
    assert.equal(state.drafts.length, 0);
    assert.equal(state.rounds.length, 1);
    assert.equal(state.historyRounds.length, 0);
    assert.equal(listRounds(dir).length, 1);
    assert.equal(getRound(dir, round.id).id, round.id);

    // Store must stay inside the Git directory and leave the working tree clean.
    const storeDir = reviewStoreDir(dir);
    assert.ok(storeDir.startsWith(join(realpathSync(dir), '.git')));
    const status = spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
    assert.equal(status.status, 0);
    const statusLines = status.stdout
      .trim()
      .split('\n')
      .filter((line) => line !== '');
    assert.ok(statusLines.every((line) => line.endsWith('cases/login.testx.yaml')));
    assert.ok(!status.stdout.includes('reviews'));

    // state.json is a pointer-only index keyed by content snapshots, not HEAD.
    const storeText = readFileSync(join(storeDir, 'state.json'), 'utf8');
    const store = JSON.parse(storeText) as {
      schema: string;
      ranges: {
        key: string;
        range: string;
        baseSnapshot: string;
        headSnapshot: string;
        baseRevision: string;
        headRevision: string;
        dir: string;
      }[];
      rounds: { id: string; rangeKey: string; dir: string }[];
    };
    assert.equal(store.schema, 'testx/review-store@1');
    assert.equal(getValidator('review-store')(store), true);
    assert.equal('drafts' in store, false);
    assert.equal(JSON.stringify(Object.keys(store).sort()), JSON.stringify(['ranges', 'rounds', 'schema']));
    assert.ok(!storeText.includes('Keep the original title'));
    assert.ok(!storeText.includes('Login succeeds with email'));
    assert.equal(store.ranges.length, 1);
    assert.equal(store.ranges[0]!.key, rangeKey);
    assert.equal(store.ranges[0]!.range, range);
    assert.equal(store.ranges[0]!.baseSnapshot, round.baseSnapshot);
    assert.equal(store.ranges[0]!.headSnapshot, round.headSnapshot);
    assert.equal(store.ranges[0]!.baseRevision, headSha);
    assert.equal(store.ranges[0]!.headRevision, 'worktree');
    assert.equal(store.ranges[0]!.dir, `ranges/${rangeKey}`);
    assert.equal(store.rounds.length, 1);
    assert.equal(store.rounds[0]!.id, round.id);
    assert.equal(store.rounds[0]!.rangeKey, rangeKey);
    assert.equal(store.rounds[0]!.dir, `ranges/${rangeKey}/rounds/${round.id}`);

    const rangeFile = JSON.parse(readFileSync(join(storeDir, 'ranges', rangeKey, 'range.json'), 'utf8')) as {
      schema: string;
      key: string;
      baseSnapshot: string;
      headSnapshot: string;
      baseRevision: string;
      headRevision: string;
      drafts: unknown[];
    };
    assert.equal(getValidator('review-range')(rangeFile), true);
    assert.equal(rangeFile.schema, 'testx/review-range@1');
    assert.equal(rangeFile.key, rangeKey);
    assert.equal(rangeFile.baseSnapshot, round.baseSnapshot);
    assert.equal(rangeFile.headSnapshot, round.headSnapshot);
    assert.equal(rangeFile.baseRevision, headSha);
    assert.equal(rangeFile.headRevision, 'worktree');
    assert.equal(rangeFile.drafts.length, 0);

    // Changes are frozen at range level, not duplicated per round.
    const rangeDir = join(storeDir, 'ranges', rangeKey);
    const changeNames = readdirSync(join(rangeDir, 'changes')).filter((name) => name.endsWith('.json'));
    assert.equal(changeNames.length, 1);
    const roundDir = join(rangeDir, 'rounds', round.id);
    assert.deepEqual(readdirSync(roundDir), ['round.json']);
    const storedRound = JSON.parse(readFileSync(join(roundDir, 'round.json'), 'utf8')) as {
      comments: Record<string, unknown>[];
      rangeKey: string;
      baseSnapshot: string;
      headSnapshot: string;
      baseRevision: string;
      headRevision: string;
      changes: { path: string; kind: string; file: string }[];
    };
    assert.equal(getValidator('review-round')(storedRound), true);
    assert.equal(storedRound.rangeKey, rangeKey);
    assert.equal(storedRound.baseSnapshot, round.baseSnapshot);
    assert.equal(storedRound.headSnapshot, round.headSnapshot);
    assert.equal(storedRound.baseRevision, headSha);
    assert.equal(storedRound.headRevision, 'worktree');
    assert.equal('base' in storedRound, false);
    assert.equal('head' in storedRound, false);
    assert.equal('updatedAt' in storedRound.comments[0]!, false);
    assert.equal(storedRound.comments[0]!['anchorStatus'], 'valid');
    assert.equal(storedRound.changes.length, 1);
    assert.match(storedRound.changes[0]!.path, /^changes\/[A-Za-z0-9._-]+\.json$/);
    const changeRecord = JSON.parse(readFileSync(join(rangeDir, storedRound.changes[0]!.path), 'utf8')) as {
      schema: string;
      rangeKey: string;
      head: { title: string };
    };
    assert.equal(getValidator('review-change')(changeRecord), true);
    assert.equal(changeRecord.schema, 'testx/review-change@1');
    assert.equal(changeRecord.rangeKey, rangeKey);
    assert.equal('roundId' in changeRecord, false);
    assert.equal(changeRecord.head.title, 'Login succeeds with email');

    // Staging the same content keeps the snapshot key: HEAD..INDEX finds the same range/round.
    git(dir, ['add', '-A']);
    const indexedKey = resolveReviewRange(dir, 'HEAD..INDEX').key;
    assert.equal(indexedKey, rangeKey);
    assert.equal(getReviewState(dir, 'HEAD..INDEX').rounds.length, 1);
    assert.equal(getReviewState(dir, 'HEAD..INDEX').rounds[0]!.id, round.id);

    // After committing, HEAD~1..HEAD has the same pair of content snapshots; the round stays attached.
    git(dir, ['commit', '-q', '-m', 'title change']);
    const committedKey = resolveReviewRange(dir, 'HEAD~1..HEAD').key;
    assert.equal(committedKey, rangeKey);
    assert.equal(getReviewState(dir, 'HEAD~1..HEAD').rounds.length, 1);
    assert.equal(getReviewState(dir, 'HEAD~1..HEAD').rounds[0]!.id, round.id);
    assert.deepEqual(readdirSync(join(storeDir, 'ranges')), [rangeKey]);
    const cleanStatus = spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
    assert.equal(cleanStatus.status, 0);
    assert.equal(cleanStatus.stdout.trim(), '');
    assert.ok(!cleanStatus.stdout.includes('reviews'));
  });

  it('keeps active comments across content snapshot changes while freezing each snapshot', () => {
    const dir = workspace(dirs);
    const range = 'HEAD..WORKTREE';
    const anchor = { kind: 'round' as const, file: '' };
    const stale = createDraft(dir, { range, anchor, body: 'Old snapshot draft.' });
    assert.match(stale.rangeKey, RANGE_KEY);
    const staleKey = stale.rangeKey;

    // Change only directory metadata; the content snapshot key must change.
    write(dir, '.testx.yaml', `${ROOT_META.replace('Review test repository', 'Review test repository v2')}\n`);
    const current = resolveReviewRange(dir, range);
    assert.notEqual(current.key, staleKey);
    assert.equal(current.baseSnapshot, snapshotIdAtRev(dir, 'HEAD'));
    assert.equal(current.headSnapshot, snapshotIdAtRev(dir, 'WORKTREE'));

    // The active draft follows the review range, not the content snapshot.
    const currentState = getReviewState(dir, range);
    assert.equal(currentState.rangeKey, current.key);
    assert.equal(currentState.drafts.length, 1);
    assert.equal(currentState.drafts[0]!.id, stale.id);
    assert.equal(currentState.drafts[0]!.rangeKey, staleKey);
    assert.equal(currentState.historyDrafts.length, 0);

    const staleState = getReviewState(dir, range, staleKey);
    assert.equal(staleState.rangeKey, staleKey);
    assert.equal(staleState.drafts.length, 1);
    assert.equal(staleState.drafts[0]!.id, stale.id);

    // Creating a new draft against a stale diff snapshot is still rejected.
    expectReviewError(
      () => createDraft(dir, { range, rangeKey: staleKey, anchor, body: 'Stale diff draft.' }),
      Code.ReviewRangeUnavailable,
    );

    // Submitting active drafts binds the round to the latest content snapshot even with an older rangeKey.
    const round = submitRound(dir, { range, rangeKey: staleKey });
    assert.equal(round.rangeKey, current.key);
    assert.equal(round.baseSnapshot, current.baseSnapshot);
    assert.equal(round.headSnapshot, current.headSnapshot);
    assert.equal(round.changes.length, 2);
    assert.equal(round.comments[0]!.id, stale.id);
    const submittedCase = round.changes.find((change) => change.file === 'cases/login.testx.yaml');
    assert.equal((submittedCase?.head as Record<string, unknown>)['title'], 'Login succeeds with email');

    const afterSubmit = getReviewState(dir, range);
    assert.equal(afterSubmit.drafts.length, 0);
    assert.equal(afterSubmit.historyDrafts.length, 0);
    assert.equal(afterSubmit.rounds.length, 1);
    assert.equal(afterSubmit.rounds[0]!.id, round.id);
    assert.equal(afterSubmit.rounds[0]!.rangeKey, current.key);
    assert.equal(afterSubmit.historyRounds.length, 0);

    // A new draft created on the current snapshot is active alongside the round.
    const fresh = createDraft(dir, { range, anchor, body: 'Fresh snapshot draft.' });
    assert.equal(fresh.rangeKey, current.key);
    assert.notEqual(fresh.rangeKey, staleKey);

    // An agent edit changes the content snapshot again after submission.
    write(dir, '.testx.yaml', `${ROOT_META.replace('Review test repository', 'Review test repository v3')}\n`);
    const next = resolveReviewRange(dir, range);
    assert.notEqual(next.key, current.key);
    const afterEdit = getReviewState(dir, range);
    assert.equal(afterEdit.rangeKey, next.key);
    assert.equal(afterEdit.drafts.length, 1);
    assert.equal(afterEdit.drafts[0]!.id, fresh.id);
    assert.equal(afterEdit.historyDrafts.length, 0);
    assert.equal(afterEdit.rounds.length, 1);
    assert.equal(afterEdit.rounds[0]!.id, round.id);
    assert.equal(afterEdit.historyRounds.length, 0);

    // An agent reply keeps the older-snapshot round awaiting human confirmation in the current rounds.
    const replied = addReply(dir, {
      commentId: round.comments[0]!.id,
      outcome: 'addressed',
      summary: 'Updated the metadata.',
    });
    assert.equal(replied.comment.status, 'replied');
    const afterReply = getReviewState(dir, range);
    assert.equal(afterReply.rounds.length, 1);
    assert.equal(afterReply.rounds[0]!.id, round.id);
    assert.equal(afterReply.historyRounds.length, 0);

    // Only after the human resolves every comment does the older-snapshot round move to history.
    confirmComment(dir, { commentId: round.comments[0]!.id, action: 'resolve' });
    const afterResolve = getReviewState(dir, range);
    assert.equal(afterResolve.rounds.length, 0);
    assert.equal(afterResolve.historyRounds.length, 1);
    assert.equal(afterResolve.historyRounds[0]!.id, round.id);

    // Reopening it brings it back to the current rounds for another fix cycle.
    confirmComment(dir, { commentId: round.comments[0]!.id, action: 'reopen' });
    const afterReopen = getReviewState(dir, range);
    assert.equal(afterReopen.rounds.length, 1);
    assert.equal(afterReopen.rounds[0]!.id, round.id);
    assert.equal(afterReopen.historyRounds.length, 0);
    const storeDir = reviewStoreDir(dir);
    assert.equal(readdirSync(join(storeDir, 'ranges')).length, 2);
  });

  it('claims a round once, records replies, and requires human confirmation to resolve or reopen', async () => {
    const dir = workspace(dirs);
    const range = 'HEAD..WORKTREE';
    createDraft(dir, {
      range,
      anchor: {
        kind: 'case',
        file: 'cases/login.testx.yaml',
        caseId: CASE_ID,
        side: 'head',
        quote: 'Login succeeds with email',
      },
      body: 'Update the case title.',
    });
    const round = submitRound(dir, { range });
    const commentId = round.comments[0]!.id;

    const claimed = await claimNextRound(dir, { agent: 'test-agent' });
    assert.equal(claimed?.id, round.id);
    assert.equal(claimed?.status, 'claimed');
    assert.equal(claimed?.claimed?.by, 'test-agent');
    assert.equal(await claimNextRound(dir), null);

    const replied = addReply(dir, {
      commentId,
      outcome: 'addressed',
      summary: 'Renamed the title.',
      changedFiles: ['cases/login.testx.yaml'],
      changedCases: [CASE_ID],
      author: 'test-agent',
    });
    assert.equal(replied.comment.status, 'replied');
    assert.equal(replied.round.status, 'replied');
    assert.equal(replied.reply.outcome, 'addressed');
    assert.deepEqual(replied.reply.changedFiles, ['cases/login.testx.yaml']);

    const resolved = confirmComment(dir, { commentId, action: 'resolve' });
    assert.equal(resolved.comment.status, 'resolved');
    assert.equal(resolved.round.status, 'closed');
    expectReviewError(
      () => addReply(dir, { commentId, outcome: 'addressed', summary: 'Again' }),
      Code.ReviewInvalidOperation,
    );

    const reopened = confirmComment(dir, { commentId, action: 'reopen' });
    assert.equal(reopened.comment.status, 'reopened');
    assert.equal(reopened.round.status, 'submitted');
    assert.equal(reopened.round.claimed, undefined);

    const reclaimed = await claimNextRound(dir, { agent: 'second-agent' });
    assert.equal(reclaimed?.id, round.id);
    const secondReply = addReply(dir, { commentId, outcome: 'addressed', summary: 'Fixed again.' });
    assert.equal(secondReply.comment.replies.length, 2);
    assert.equal(secondReply.round.status, 'replied');
    const closedAgain = confirmComment(dir, { commentId, action: 'resolve' });
    assert.equal(closedAgain.round.status, 'closed');

    const records = exportFeedback(dir);
    assert.equal(records.length, 1);
    assert.equal(records[0]!.schema, 'testx/review-feedback@1');
    assert.equal(records[0]!.commentStatus, 'resolved');
    assert.equal(records[0]!.anchorStatus, 'valid');
    assert.equal(records[0]!.rangeKey, round.rangeKey);
    assert.equal(records[0]!.baseSnapshot, round.baseSnapshot);
    assert.equal(records[0]!.headSnapshot, round.headSnapshot);
    assert.equal(records[0]!.baseRevision, round.baseRevision);
    assert.equal(records[0]!.headRevision, round.headRevision);
    assert.equal('base' in records[0]!, false);
    assert.equal('head' in records[0]!, false);
    assert.equal(records[0]!.replies.length, 2);
    assert.equal(records[0]!.anchor.kind, 'case');
    assert.equal(records[0]!.changes.length, 1);
    assert.equal(getValidator('review-feedback')(records[0]), true);
  });

  it('resolves anchor statuses without silently attaching comments to the wrong target', () => {
    const stepA = { action: 'Open /login', expect: 'Show login form' };
    const stepB = { action: 'Submit credentials', expect: 'Show dashboard' };
    const steps = [stepA, stepB, stepB];
    const base = {
      id: 'id-a',
      title: 'Old title',
      status: 'draft',
      tags: ['auth', 'legacy'],
      steps: [{ action: 'Open /login', expect: 'Show login form' }],
    };
    const head = { id: 'id-a', title: 'New title', status: 'active', tags: ['auth'], steps };
    const changes: ReviewChangeSnapshot[] = [
      {
        kind: 'modified',
        file: 'cases/new.testx.yaml',
        id: 'id-a',
        fromFile: 'cases/old.testx.yaml',
        base,
        head,
      },
    ];
    const quoteStep = (step: unknown): string => JSON.stringify(step);

    assert.equal(resolveAnchorStatus({ kind: 'round', file: '' }, changes), 'valid');
    assert.equal(
      resolveAnchorStatus(
        { kind: 'case', file: 'cases/moved.testx.yaml', caseId: 'id-a', side: 'head', quote: 'New title' },
        changes,
      ),
      'valid',
    );
    assert.equal(
      resolveAnchorStatus({ kind: 'case', file: 'cases/old.testx.yaml', side: 'head', quote: 'New title' }, changes),
      'valid',
    );
    assert.equal(
      resolveAnchorStatus({ kind: 'case', file: 'cases/new.testx.yaml', side: 'head', quote: 'Old title' }, changes),
      'changed',
    );
    assert.equal(
      resolveAnchorStatus(
        { kind: 'case', file: 'cases/missing.testx.yaml', side: 'head', quote: 'New title' },
        changes,
      ),
      'outdated',
    );
    assert.equal(
      resolveAnchorStatus(
        {
          kind: 'field',
          file: 'cases/new.testx.yaml',
          caseId: 'id-a',
          field: 'title',
          side: 'head',
          quote: 'New title',
        },
        changes,
      ),
      'valid',
    );
    assert.equal(
      resolveAnchorStatus(
        {
          kind: 'field',
          file: 'cases/new.testx.yaml',
          caseId: 'id-a',
          field: 'title',
          side: 'head',
          quote: 'Old title',
        },
        changes,
      ),
      'changed',
    );
    assert.equal(
      resolveAnchorStatus(
        { kind: 'field', file: 'cases/new.testx.yaml', caseId: 'id-a', field: 'priority', side: 'head', quote: 'P1' },
        changes,
      ),
      'outdated',
    );
    assert.equal(
      resolveAnchorStatus(
        {
          kind: 'field',
          file: 'cases/new.testx.yaml',
          caseId: 'id-a',
          field: 'title',
          side: 'base',
          quote: 'Old title',
        },
        changes,
      ),
      'valid',
    );
    assert.equal(
      resolveAnchorStatus(
        { kind: 'tag', file: 'cases/new.testx.yaml', caseId: 'id-a', tag: 'auth', side: 'head', quote: 'auth' },
        changes,
      ),
      'valid',
    );
    assert.equal(
      resolveAnchorStatus(
        { kind: 'tag', file: 'cases/new.testx.yaml', caseId: 'id-a', tag: 'legacy', side: 'base', quote: 'legacy' },
        changes,
      ),
      'valid',
    );
    assert.equal(
      resolveAnchorStatus(
        { kind: 'tag', file: 'cases/new.testx.yaml', caseId: 'id-a', tag: 'legacy', side: 'head', quote: 'legacy' },
        changes,
      ),
      'outdated',
    );
    // The only unique step quote is stepA at index 0; pointing stepIndex at 1 means it moved.
    assert.equal(
      resolveAnchorStatus(
        {
          kind: 'step',
          file: 'cases/new.testx.yaml',
          caseId: 'id-a',
          side: 'head',
          stepIndex: 0,
          quote: quoteStep(stepA),
        },
        changes,
      ),
      'valid',
    );
    assert.equal(
      resolveAnchorStatus(
        {
          kind: 'step',
          file: 'cases/new.testx.yaml',
          caseId: 'id-a',
          side: 'head',
          stepIndex: 1,
          quote: quoteStep(stepA),
        },
        changes,
      ),
      'relocated',
    );
    // Duplicate stepB steps are ambiguous and must not be guessed.
    assert.equal(
      resolveAnchorStatus(
        {
          kind: 'step',
          file: 'cases/new.testx.yaml',
          caseId: 'id-a',
          side: 'head',
          stepIndex: 1,
          quote: quoteStep(stepB),
        },
        changes,
      ),
      'outdated',
    );
    assert.equal(
      resolveAnchorStatus(
        {
          kind: 'step',
          file: 'cases/new.testx.yaml',
          caseId: 'id-a',
          side: 'head',
          stepIndex: 0,
          quote: 'Write a missing step',
        },
        changes,
      ),
      'outdated',
    );
    assert.equal(
      resolveAnchorStatus(
        {
          kind: 'step',
          file: 'cases/new.testx.yaml',
          caseId: 'id-a',
          side: 'head',
          stepIndex: 0,
          stepField: 'missingField',
          quote: quoteStep(stepA),
        },
        changes,
      ),
      'outdated',
    );
  });

  it('resolves directory grouping and directory metadata anchors', () => {
    const metaBase = { schema: 'testx/dir@1', title: 'Old auth', description: 'Auth cases' };
    const metaHead = { schema: 'testx/dir@1', title: 'New auth', description: 'Auth cases' };
    const changes: ReviewChangeSnapshot[] = [
      {
        kind: 'modified',
        file: 'cases/auth/new.testx.yaml',
        id: 'id-a',
        fromFile: 'cases/legacy/old.testx.yaml',
        base: { id: 'id-a', title: 'Old' },
        head: { id: 'id-a', title: 'New' },
      },
      { kind: 'modified', file: 'cases/auth/.testx.yaml', base: metaBase, head: metaHead },
      { kind: 'removed', file: '.testx.yaml', base: { schema: 'testx/dir@1', title: 'Root' } },
    ];

    assert.equal(
      resolveAnchorStatus({ kind: 'dir', file: 'cases/auth/.testx.yaml', dir: 'cases/auth', quote: 'Auth' }, changes),
      'valid',
    );
    assert.equal(
      resolveAnchorStatus(
        { kind: 'dir', file: 'cases/legacy/.testx.yaml', dir: 'cases/legacy', quote: 'Legacy' },
        changes,
      ),
      'valid',
    );
    assert.equal(
      resolveAnchorStatus(
        { kind: 'dir', file: 'cases/other/.testx.yaml', dir: 'cases/other', quote: 'Other' },
        changes,
      ),
      'outdated',
    );
    assert.equal(resolveAnchorStatus({ kind: 'dir', file: '.testx.yaml', dir: '', quote: '(root)' }, changes), 'valid');
    assert.equal(resolveAnchorStatus({ kind: 'dir', file: '.testx.yaml', dir: '', quote: '(root)' }, []), 'outdated');

    assert.equal(
      resolveAnchorStatus(
        {
          kind: 'dir',
          file: 'cases/auth/.testx.yaml',
          dir: 'cases/auth',
          field: 'title',
          side: 'head',
          quote: 'New auth',
        },
        changes,
      ),
      'valid',
    );
    assert.equal(
      resolveAnchorStatus(
        {
          kind: 'dir',
          file: 'cases/auth/.testx.yaml',
          dir: 'cases/auth',
          field: 'title',
          side: 'head',
          quote: 'Old auth',
        },
        changes,
      ),
      'changed',
    );
    assert.equal(
      resolveAnchorStatus(
        {
          kind: 'dir',
          file: 'cases/auth/.testx.yaml',
          dir: 'cases/auth',
          field: 'title',
          side: 'base',
          quote: 'Old auth',
        },
        changes,
      ),
      'valid',
    );
    assert.equal(
      resolveAnchorStatus(
        { kind: 'dir', file: 'cases/auth/.testx.yaml', dir: 'cases/auth', field: 'missing', side: 'head', quote: 'x' },
        changes,
      ),
      'outdated',
    );
    assert.equal(
      resolveAnchorStatus(
        {
          kind: 'dir',
          file: 'cases/other/.testx.yaml',
          dir: 'cases/other',
          field: 'title',
          side: 'head',
          quote: 'Other',
        },
        changes,
      ),
      'outdated',
    );
    assert.equal(
      resolveAnchorStatus({ kind: 'dir', file: '.testx.yaml', dir: '', field: 'title', quote: 'Root' }, changes),
      'valid',
    );
  });

  it('normalizes directory anchors and freezes directory metadata changes in snapshots', () => {
    const dir = workspace(dirs);
    const range = 'HEAD..WORKTREE';
    write(dir, 'cases/auth/.testx.yaml', 'schema: testx/dir@1\ntitle: Auth cases\n');

    const draft = createDraft(dir, {
      range,
      anchor: { kind: 'dir', dir: '\\cases\\auth\\', field: ' title ', side: 'head', quote: 'Auth cases' },
      body: 'Clarify this directory title.',
    });
    assert.deepEqual(draft.anchor, {
      kind: 'dir',
      file: 'cases/auth/.testx.yaml',
      dir: 'cases/auth',
      field: 'title',
      side: 'head',
      quote: 'Auth cases',
    });

    const rootDraft = createDraft(dir, {
      range,
      anchor: { kind: 'dir', dir: '', quote: 'Review test repository' },
      body: 'Root directory grouping comment.',
    });
    assert.deepEqual(rootDraft.anchor, { kind: 'dir', file: '.testx.yaml', dir: '', quote: 'Review test repository' });

    const round = submitRound(dir, { range });
    const comment = round.comments.find((item) => item.id === draft.id);
    assert.ok(comment);
    assert.equal(comment.anchorStatus, 'valid');
    assert.equal(comment.anchor.kind, 'dir');
    assert.equal(comment.anchor.dir, 'cases/auth');
    const rootComment = round.comments.find((item) => item.id === rootDraft.id);
    assert.ok(rootComment);
    assert.equal(rootComment.anchorStatus, 'valid');

    const metaChange = round.changes.find((item) => item.file === 'cases/auth/.testx.yaml');
    assert.ok(metaChange);
    assert.equal(metaChange.kind, 'added');
    assert.equal((metaChange.head as Record<string, unknown>)['title'], 'Auth cases');

    const storeDir = reviewStoreDir(dir);
    const state = JSON.parse(readFileSync(join(storeDir, 'state.json'), 'utf8')) as { rounds: { dir: string }[] };
    const storedRound = JSON.parse(readFileSync(join(storeDir, state.rounds[0]!.dir, 'round.json'), 'utf8')) as unknown;
    assert.equal(getValidator('review-round')(storedRound), true);

    const fieldDraft = createDraft(dir, {
      range,
      anchor: { kind: 'dir', dir: 'cases/auth', field: 'title', side: 'head', quote: 'auth cases' },
      body: 'Case differs from the quote.',
    });
    const fieldRound = submitRound(dir, { range });
    const fieldComment = fieldRound.comments.find((item) => item.id === fieldDraft.id);
    assert.ok(fieldComment);
    assert.equal(fieldComment.anchorStatus, 'changed');
  });

  it('rejects invalid directory anchors', () => {
    const dir = workspace(dirs);
    const range = 'HEAD..WORKTREE';
    for (const anchor of [
      { kind: 'dir', quote: 'missing dir' },
      { kind: 'dir', dir: '../outside', quote: 'parent' },
      { kind: 'dir', dir: '/cases/auth', quote: 'absolute' },
      { kind: 'dir', dir: 'cases/./auth', quote: 'dot segment' },
      { kind: 'dir', dir: 'cases', quote: '' },
    ]) {
      expectReviewError(() => createDraft(dir, { range, anchor, body: 'bad' }), Code.ReviewInvalidOperation);
    }
  });

  it('keeps outdated anchors actionable and exports their status', () => {
    const dir = workspace(dirs);
    const range = 'HEAD..WORKTREE';
    createDraft(dir, {
      range,
      anchor: {
        kind: 'field',
        file: 'cases/login.testx.yaml',
        caseId: CASE_ID,
        field: 'nonexistent',
        side: 'head',
        quote: 'whatever',
      },
      body: 'This anchor is outdated but still actionable.',
    });
    const round = submitRound(dir, { range });
    const comment = round.comments[0]!;
    assert.equal(comment.anchorStatus, 'outdated');
    assert.equal(comment.status, 'submitted');

    const replied = addReply(dir, { commentId: comment.id, outcome: 'needs-info', summary: 'Target is gone.' });
    assert.equal(replied.comment.status, 'replied');
    assert.equal(replied.comment.anchorStatus, 'outdated');
    const resolved = confirmComment(dir, { commentId: comment.id, action: 'resolve' });
    assert.equal(resolved.comment.status, 'resolved');
    assert.equal(resolved.round.status, 'closed');

    const records = exportFeedback(dir);
    assert.equal(records[0]!.anchorStatus, 'outdated');
    assert.equal(records[0]!.commentStatus, 'resolved');
  });

  it('waits for a newly submitted round until the timeout', async () => {
    const dir = workspace(dirs);
    const range = 'HEAD..WORKTREE';

    const empty = await claimNextRound(dir, { waitMs: 50 });
    assert.equal(empty, null);

    const waiting = claimNextRound(dir, { agent: 'waiter', waitMs: 5000 });
    setTimeout(() => {
      createDraft(dir, {
        range,
        anchor: { kind: 'round', file: '' },
        body: 'Newly submitted feedback.',
      });
      submitRound(dir, { range });
    }, 50);
    const claimed = await waiting;
    assert.equal(claimed?.status, 'claimed');
    assert.equal(claimed?.claimed?.by, 'waiter');
    assert.equal(claimed?.comments[0]?.body, 'Newly submitted feedback.');
  });

  it('rejects range, round, or pointer files that violate their schemas', () => {
    const dir = workspace(dirs);
    const range = 'HEAD..WORKTREE';
    createDraft(dir, {
      range,
      anchor: { kind: 'round', file: '' },
      body: 'Keep the store valid.',
    });
    submitRound(dir, { range });
    const storeDir = reviewStoreDir(dir);
    const state = JSON.parse(readFileSync(join(storeDir, 'state.json'), 'utf8')) as {
      ranges: { dir: string }[];
      rounds: { dir: string }[];
    };
    const roundPath = join(storeDir, state.rounds[0]!.dir, 'round.json');
    const storedRound = JSON.parse(readFileSync(roundPath, 'utf8')) as {
      comments: Record<string, unknown>[];
    };
    storedRound.comments[0]!.status = 'orphaned';
    writeFileSync(roundPath, JSON.stringify(storedRound), 'utf8');
    expectReviewError(() => getReviewState(dir), Code.ReviewStore);

    const corruptRangeDir = workspace(dirs);
    createDraft(corruptRangeDir, {
      range,
      anchor: { kind: 'round', file: '' },
      body: 'Valid draft.',
    });
    const rangeStoreDir = reviewStoreDir(corruptRangeDir);
    const rangeState = JSON.parse(readFileSync(join(rangeStoreDir, 'state.json'), 'utf8')) as {
      ranges: { dir: string }[];
    };
    const rangePath = join(rangeStoreDir, rangeState.ranges[0]!.dir, 'range.json');
    const rangeFile = JSON.parse(readFileSync(rangePath, 'utf8')) as Record<string, unknown>;
    rangeFile['drafts'] = 'broken';
    writeFileSync(rangePath, JSON.stringify(rangeFile), 'utf8');
    expectReviewError(() => getReviewState(corruptRangeDir), Code.ReviewStore);

    const badPointerDir = workspace(dirs);
    const badStoreDir = reviewStoreDir(badPointerDir);
    mkdirSync(badStoreDir, { recursive: true });
    const badState = {
      schema: 'testx/review-store@1',
      ranges: [
        {
          key: 'abcdef0..worktree',
          range: 'HEAD..WORKTREE',
          baseSnapshot: 'snap-v1-0000000000000000000000000000000000000000000000000000000000000000',
          headSnapshot: 'snap-v1-1111111111111111111111111111111111111111111111111111111111111111',
          baseRevision: 'abcdef0',
          headRevision: 'worktree',
          dir: 'ranges/outside',
        },
      ],
      rounds: [],
    };
    writeFileSync(join(badStoreDir, 'state.json'), JSON.stringify(badState), 'utf8');
    expectReviewError(() => getReviewState(badPointerDir), Code.ReviewStore);

    const oldLayoutDir = workspace(dirs);
    const oldStoreDir = reviewStoreDir(oldLayoutDir);
    mkdirSync(oldStoreDir, { recursive: true });
    const oldLayoutState = { schema: 'testx/review-store@1', drafts: [], rounds: [] };
    writeFileSync(join(oldStoreDir, 'state.json'), JSON.stringify(oldLayoutState), 'utf8');
    expectReviewError(() => getReviewState(oldLayoutDir), Code.ReviewStore);
  });

  it('rejects invalid drafts, empty submissions, and non-Git directories', () => {
    const dir = workspace(dirs);
    const range = 'HEAD..WORKTREE';

    expectReviewError(
      () =>
        createDraft(dir, {
          range,
          anchor: { kind: 'case', file: '../outside.testx.yaml', quote: 'Title' },
          body: 'bad',
        }),
      Code.ReviewInvalidOperation,
    );
    expectReviewError(
      () =>
        createDraft(dir, {
          range,
          anchor: { kind: 'case', file: 'cases/login.testx.yaml', side: 'head' },
          body: 'missing quote',
        }),
      Code.ReviewInvalidOperation,
    );
    expectReviewError(
      () =>
        createDraft(dir, {
          range,
          anchor: { kind: 'round', file: '' },
          body: '   ',
        }),
      Code.ReviewInvalidOperation,
    );
    expectReviewError(() => submitRound(dir, { range }), Code.ReviewInvalidOperation);
    expectReviewError(() => submitRound(dir, { rangeKey: 'not-a-key' }), Code.ReviewRangeUnavailable);

    const draft = createDraft(dir, {
      range,
      anchor: { kind: 'round', file: '' },
      body: 'A round remark.',
    });
    deleteDraft(dir, draft.id);
    expectReviewError(() => deleteDraft(dir, draft.id), Code.ReviewCommentNotFound);
    expectReviewError(() => getRound(dir, 'r-missing'), Code.ReviewRoundNotFound);

    const plain = mkdtempSync(join(tmpdir(), 'testx-review-no-git-'));
    dirs.push(plain);
    expectReviewError(() => getReviewState(plain), Code.ReviewNotGit);
  });

  it('reports a busy review store lock as a claim conflict', () => {
    const dir = workspace(dirs);
    const storeDir = reviewStoreDir(dir);
    mkdirSync(storeDir, { recursive: true });
    writeFileSync(join(storeDir, 'lock'), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), 'utf8');
    expectReviewError(
      () =>
        createDraft(dir, {
          range: 'HEAD..WORKTREE',
          anchor: { kind: 'round', file: '' },
          body: 'Blocked by a live lock.',
        }),
      Code.ReviewClaimConflict,
    );
  });
});
