#!/usr/bin/env node
/**
 * testx CLI entry point.
 *
 * Conventions:
 * - Every command supports `--format=json` with a stable output structure for agents and scripts;
 * - Exit codes: 0 success; 1 validation failed or --check found differences; 2 usage or internal error.
 */

import { readFileSync } from 'node:fs';
import { runDiff } from './commands/diff.ts';
import { runFmt } from './commands/fmt.ts';
import { runInit } from './commands/init.ts';
import { runMergeDriver } from './commands/merge-driver.ts';
import { runNew } from './commands/new-case.ts';
import { runReview } from './commands/review.ts';
import { runSchema } from './commands/schema.ts';
import { EXIT_OK, EXIT_USAGE, fail } from './commands/shared.ts';
import { runShow } from './commands/show.ts';
import { runTestxify } from './commands/testxify.ts';
import { runValidate } from './commands/validate.ts';

const USAGE = `testx - AI-agent-friendly test-case-as-code tool

Usage:
  testx init [path] [--title=<title>] [--no-git] [--no-hooks] [--format=json]
      Initialize a TestX repository: .testx.yaml, .gitattributes, Git merge driver,
      pre-commit index hook, and .testx/index.json

  testx validate [path...] [--format=json] [--root=<dir>]
      Validate case files (profile / schema / semantics / repository)

  testx fmt [path...] [--check] [--root=<dir>]
      Format case files canonically; --check only reports without writing, exits 1 on differences

  testx show <case id> [--brief] [--format=json] [--root=<dir>]
      Show a case by id; --brief prints a one-line summary

  testx new case --title=<title> [--dir=<dir>] [--id=<uuid>]
                 [--tag=<tag>]... [--priority=P0..P3] [--owner=<owner>]
      Generate a case skeleton with a fresh UUID

  testx diff <base>..<head> [--format=json] [--root=<dir>]
      Show semantic diff between two Git revisions (case, field, step, tag, format-only changes);
      INDEX reads the staging area and WORKTREE the working tree (e.g. HEAD..INDEX, HEAD..WORKTREE)

  testx merge-driver <base> <ours> <theirs>
      Git merge driver entry point: three-way field-level merge; exits 1 on conflict

  testx schema [case|dir|review-store|review-range|review-round|review-change|review-feedback]
      Print the JSON Schema (default: case)

  testx testxify [path] [--host=<host>] [--port=<port>] [--review]
      Serve a visualization and semantic diff review UI; --review enables local
      diff comments and agent handoff (loopback-only)

  testx testxify serve [path] [--host=<host>] [--port=<port>] [--review] [--format=json]
      Same as 'testx testxify', with an explicit serve subcommand

  testx testxify index [path] [--check] [--root=<dir>] [--format=json]
      Write .testx/index.json for the embedded (serverless) frontend; --check exits 1 when it is stale

  testx testxify hook install|uninstall [path] [--root=<dir>] [--format=json]
      Install or remove the pre-commit hook that keeps .testx/index.json up to date

  testx review next [--wait] [--timeout=<seconds>] [--agent=<name>] [--format=json]
      Claim the next submitted diff review round for an agent
  testx review list|show|reply|export ...
      Inspect rounds, reply to comments, and export feedback records (see 'testx review --help')

Common options:
  --root=<dir>   Repository root (defaults to searching upward for the outermost .testx.yaml)
  --format=json  Emit JSON
  -h, --help     Show help
  -v, --version  Show version
`;

function version(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const command = argv[0];

  if (command === undefined || command === '-h' || command === '--help' || command === 'help') {
    process.stdout.write(USAGE);
    return command === undefined ? EXIT_USAGE : EXIT_OK;
  }
  if (command === '-v' || command === '--version' || command === 'version') {
    process.stdout.write(`${version()}\n`);
    return EXIT_OK;
  }

  const rest = argv.slice(1);
  switch (command) {
    case 'init':
      return runInit(rest);
    case 'validate':
      return runValidate(rest);
    case 'fmt':
      return runFmt(rest);
    case 'show':
      return runShow(rest);
    case 'new':
      return runNew(rest);
    case 'diff':
      return runDiff(rest);
    case 'merge-driver':
      return runMergeDriver(rest);
    case 'review':
      return runReview(rest);
    case 'schema':
      return runSchema(rest);
    case 'testxify':
      return runTestxify(rest);
    default:
      fail(`unknown command: ${command} (run testx --help for usage)`);
  }
}

try {
  process.exitCode = await main();
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`testx: ${message}\n`);
  process.exitCode = EXIT_USAGE;
}
