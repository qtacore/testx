import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { findRoot } from '../repo/repo.ts';
import {
  addReply,
  claimNextRound,
  exportFeedback,
  getRound,
  listRounds,
  ReviewError,
  serializeFeedbackJsonl,
  type ReviewAnchor,
  type ReviewComment,
  type ReviewRound,
} from '../testxify/review.ts';
import { EXIT_FAILED, EXIT_OK, emitJson, fail, resolveRootOption } from './shared.ts';

const USAGE = `review - diff review comments and agent handoff

Usage:
  testx review next [--wait] [--timeout=<seconds>] [--agent=<name>] [--root=<dir>] [--format=json]
      Claim and print the next submitted review round (optionally wait for one)
  testx review list [--root=<dir>] [--format=json]
      List review rounds and their status
  testx review show <round-id> [--root=<dir>] [--format=json]
      Show a review round with comments, replies, and statuses
  testx review reply <comment-id> --outcome=<addressed|needs-info|declined> --summary=<text>
                     [--file=<path>]... [--case=<id>]... [--agent=<name>] [--root=<dir>] [--format=json]
      Record an agent reply on a review comment
  testx review export [--output=<file>] [--root=<dir>] [--format=json]
      Export schema-versioned JSONL feedback records for all review rounds

Notes:
  - Comments are created in the testxify Review view (run 'testx testxify --review').
  - The review store lives inside the repository's Git directory and is never committed.
  - Humans confirm resolved/reopened comments in the testxify UI; the CLI cannot resolve them.
`;

function describeAnchor(anchor: ReviewAnchor): string {
  switch (anchor.kind) {
    case 'round':
      return 'whole round';
    case 'case':
      return `case ${anchor.file}`;
    case 'field':
      return `field ${anchor.field ?? '?'} in ${anchor.file}`;
    case 'tag':
      return `tag #${anchor.tag ?? '?'} in ${anchor.file}`;
    case 'step': {
      const step = (anchor.stepIndex ?? 0) + 1;
      const field = anchor.stepField === undefined ? '' : ` ${anchor.stepField}`;
      return `step ${step}${field} in ${anchor.file}`;
    }
    case 'dir': {
      const dir = anchor.dir === undefined || anchor.dir === '' ? '(root)' : anchor.dir;
      const field = anchor.field === undefined ? '' : ` field ${anchor.field}`;
      return `directory ${dir}${field}`;
    }
    default:
      return anchor.file;
  }
}

function printComment(comment: ReviewComment, indent = ''): void {
  const meta = [`status=${comment.status}`, `anchor=${comment.anchorStatus}`];
  if (comment.category !== undefined) meta.push(`category=${comment.category}`);
  if (comment.severity !== undefined) meta.push(`severity=${comment.severity}`);
  process.stdout.write(`${indent}- ${comment.id} [${meta.join(', ')}] ${comment.body}\n`);
  process.stdout.write(`${indent}  anchor: ${describeAnchor(comment.anchor)}\n`);
  for (const reply of comment.replies) {
    const files = reply.changedFiles.length > 0 ? `; files=${reply.changedFiles.join(', ')}` : '';
    const cases = reply.changedCases.length > 0 ? `; cases=${reply.changedCases.join(', ')}` : '';
    process.stdout.write(
      `${indent}  reply ${reply.id} (${reply.outcome}, ${reply.author}): ${reply.summary}${files}${cases}\n`,
    );
  }
}

function printRound(round: ReviewRound): void {
  const claim = round.claimed === undefined ? '' : `; claimed by ${round.claimed.by} until ${round.claimed.leaseUntil}`;
  process.stdout.write(`round ${round.id} [${round.status}${claim}]\n`);
  process.stdout.write(`  range: ${round.range} (${round.baseRevision} .. ${round.headRevision})\n`);
  process.stdout.write(`  snapshots: ${round.baseSnapshot} .. ${round.headSnapshot}\n`);
  if (round.summary !== '') process.stdout.write(`  summary: ${round.summary}\n`);
  process.stdout.write(`  comments: ${round.comments.length}\n`);
  for (const comment of round.comments) printComment(comment, '  ');
}

function errorExit(err: ReviewError, asJson: boolean): number {
  if (asJson) emitJson({ ok: false, code: err.code, error: err.message });
  else process.stderr.write(`testx: ${err.code}: ${err.message}\n`);
  return EXIT_FAILED;
}

function parseTimeoutSeconds(value: string | undefined): number {
  if (value === undefined) return 60;
  if (!/^\d+(?:\.\d+)?$/.test(value)) fail(`invalid --timeout value: ${value} (expected seconds)`);
  return Number(value);
}

async function runNext(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    allowPositionals: false,
    options: {
      wait: { type: 'boolean' },
      timeout: { type: 'string' },
      agent: { type: 'string' },
      root: { type: 'string' },
      format: { type: 'string' },
    },
  });
  const asJson = values.format === 'json';
  const root = findRoot(resolveRootOption(values.root));
  const waitMs = values.wait ? Math.round(parseTimeoutSeconds(values.timeout) * 1000) : 0;
  try {
    const round = await claimNextRound(root, {
      ...(values.agent === undefined ? {} : { agent: values.agent }),
      waitMs,
    });
    if (asJson) {
      emitJson({ ok: true, round });
      return EXIT_OK;
    }
    if (round === null) {
      process.stdout.write('No pending review rounds.\n');
      return EXIT_OK;
    }
    printRound(round);
    return EXIT_OK;
  } catch (err) {
    if (err instanceof ReviewError) return errorExit(err, asJson);
    throw err;
  }
}

function runList(argv: string[]): number {
  const { values } = parseArgs({
    args: argv,
    allowPositionals: false,
    options: {
      root: { type: 'string' },
      format: { type: 'string' },
    },
  });
  const asJson = values.format === 'json';
  const root = findRoot(resolveRootOption(values.root));
  try {
    const rounds = listRounds(root);
    if (asJson) {
      emitJson({ ok: true, rounds });
      return EXIT_OK;
    }
    if (rounds.length === 0) {
      process.stdout.write('No review rounds.\n');
      return EXIT_OK;
    }
    for (const round of rounds) {
      const summary = round.summary === '' ? '' : `  ${round.summary}`;
      process.stdout.write(
        `${round.id}  ${round.status}  ${round.comments.length} comment${round.comments.length === 1 ? '' : 's'}  ${round.createdAt}  ${round.range}${summary}\n`,
      );
    }
    return EXIT_OK;
  } catch (err) {
    if (err instanceof ReviewError) return errorExit(err, asJson);
    throw err;
  }
}

function runShow(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      root: { type: 'string' },
      format: { type: 'string' },
    },
  });
  const asJson = values.format === 'json';
  const roundId = positionals[0];
  if (roundId === undefined) fail('review show requires a round id');
  if (positionals.length > 1) fail('review show accepts exactly one round id');
  const root = findRoot(resolveRootOption(values.root));
  try {
    const round = getRound(root, roundId);
    if (asJson) {
      emitJson({ ok: true, round });
      return EXIT_OK;
    }
    printRound(round);
    return EXIT_OK;
  } catch (err) {
    if (err instanceof ReviewError) return errorExit(err, asJson);
    throw err;
  }
}

function runReply(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      outcome: { type: 'string' },
      summary: { type: 'string' },
      file: { type: 'string', multiple: true },
      case: { type: 'string', multiple: true },
      agent: { type: 'string' },
      root: { type: 'string' },
      format: { type: 'string' },
    },
  });
  const asJson = values.format === 'json';
  const commentId = positionals[0];
  if (commentId === undefined) fail('review reply requires a comment id');
  if (positionals.length > 1) fail('review reply accepts exactly one comment id');
  if (values.outcome === undefined) {
    fail('review reply requires --outcome=<addressed|needs-info|declined>');
  }
  if (values.summary === undefined) fail('review reply requires --summary=<text>');
  const root = findRoot(resolveRootOption(values.root));
  try {
    const result = addReply(root, {
      commentId,
      outcome: values.outcome,
      summary: values.summary,
      changedFiles: values.file ?? [],
      changedCases: values.case ?? [],
      ...(values.agent === undefined ? {} : { author: values.agent }),
    });
    if (asJson) {
      emitJson({ ok: true, ...result });
      return EXIT_OK;
    }
    process.stdout.write(
      `Recorded reply ${result.reply.id} on ${result.comment.id} (${result.reply.outcome}); round ${result.round.id} is now ${result.round.status}\n`,
    );
    return EXIT_OK;
  } catch (err) {
    if (err instanceof ReviewError) return errorExit(err, asJson);
    throw err;
  }
}

function runExport(argv: string[]): number {
  const { values } = parseArgs({
    args: argv,
    allowPositionals: false,
    options: {
      output: { type: 'string' },
      root: { type: 'string' },
      format: { type: 'string' },
    },
  });
  const asJson = values.format === 'json';
  const root = findRoot(resolveRootOption(values.root));
  try {
    const records = exportFeedback(root);
    if (values.output === undefined) {
      if (asJson) {
        emitJson({ ok: true, count: records.length, records });
      } else {
        process.stdout.write(serializeFeedbackJsonl(records));
      }
      return EXIT_OK;
    }
    const target = resolve(values.output);
    writeFileSync(target, serializeFeedbackJsonl(records), 'utf8');
    if (asJson) {
      emitJson({ ok: true, count: records.length, path: target });
    } else {
      process.stdout.write(`Wrote ${records.length} feedback record${records.length === 1 ? '' : 's'} to ${target}\n`);
    }
    return EXIT_OK;
  } catch (err) {
    if (err instanceof ReviewError) return errorExit(err, asJson);
    throw err;
  }
}

export async function runReview(argv: string[]): Promise<number> {
  const first = argv[0];
  if (first === undefined) {
    fail(`review requires a subcommand (run 'testx review --help' for usage)`);
  }
  if (first === '-h' || first === '--help' || first === 'help') {
    process.stdout.write(USAGE);
    return EXIT_OK;
  }
  switch (first) {
    case 'next':
      return await runNext(argv.slice(1));
    case 'list':
      return runList(argv.slice(1));
    case 'show':
      return runShow(argv.slice(1));
    case 'reply':
      return runReply(argv.slice(1));
    case 'export':
      return runExport(argv.slice(1));
    default:
      fail(`unknown review subcommand: ${first} (run 'testx review --help' for usage)`);
  }
}
