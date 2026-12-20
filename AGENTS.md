# TestX - Agent Guide

TestX is an AI-agent-friendly "test cases as code" tool. `README.md` indexes the documentation under `docs/`, which is the single source of truth for the TestX DSL (`dsl.md`), CLI and error codes (`cli.md`), semantic diff/merge (`diff-merge.md`), `testxify` (`testxify.md`), and environment, layout, pre-commit, CI/release, and UAT (`development.md`). This file only lists the rules an agent must follow when changing the repository.

## Language

Use English only for code, comments, documentation, CLI messages, test data, and commit messages. The only exception is the localized Web UI copy in `src/testxify/web/locales/` (for example `zh-cn.ts`), which holds translated UI text.

## Workflow

- Read the relevant document under `docs/` before changing behavior, layout, CLI output, or `testxify` (`development.md` for environment and directory conventions).
- Run `pnpm typecheck` and `pnpm test` while developing; also run `pnpm lint`, `pnpm format:check`, and `pnpm test:e2e` when the change touches their scope. All scripts are listed in `docs/development.md`.
- Follow `TESTINGS.md` for the required verification. `test-agent` (configured in `.codebuddy/agents/test-agent.md`) owns this verification, including running the UAT cases under `uat/`.

### Before every commit

1. Summarize the intent of the pending change for `test-agent`: what changed, why, expected behavior, affected areas, and the suggested UAT scope (`smoke`, `full`, or explicit cases; use `full` for release work). State that it should verify the uncommitted working-tree changes.
2. Delegate the verification to the `test-agent` subagent with that summary. It checks that every item in `TESTINGS.md` has a recorded result (pre-commit check, unit tests, e2e, relevant UAT), executes the UAT scope per `uat/AGENTS.md`, and returns `Verdict: PASS` or `Verdict: FAIL` with evidence.
3. If `test-agent` returns `FAIL`, fix the reported failures in the main agent, update the intent summary if the change scope changed, and delegate to `test-agent` again. Repeat until it returns `PASS`.
4. Only after `test-agent` returns `PASS`, ask the user to review the change. Do not commit, bypass hooks (`--no-verify`), or claim the change is done while verification is failing.

## Code requirements

- Use strict ESM TypeScript (NodeNext); keep `.ts` import extensions and avoid `any`.
- Error codes are a stable contract: only add new codes, never rename or reuse retired ones.
- Change the JSON Schema together with validation logic; the schema is the source of truth.
- Preserve format idempotence and the round-trip safety check in `fmt`.
- Do not edit `dist/` by hand; regenerate it with `pnpm build`.
- The `testxify` browser frontend lives in `src/testxify/web/` as a React 19 + TypeScript app bundled by Vite; do not add handwritten JS under `assets/`. Rebuild it with `pnpm build:web` or `pnpm build` after frontend changes.
- `testxify` is read-only for now; do not add write endpoints without an explicit design for `serve --write`.
- The embedded bundle runs with no Git and no API: keep it read-only, hide the Review tab through `supportsDiff`, and keep `api.ts` and `embed.ts` exporting the same surface (`fetchIndex`, `fetchCaseText`, `fetchDiff`, `supportsDiff`). It reads the committed `.testx/index.json`, so `testx testxify index` must keep writing a deterministic file (no timestamp, no local directory name) and `--check` must stay able to detect staleness.
- `testx testxify hook install` writes a marked block into the repository's effective hooks directory, inserts it before any `exec` line so it still runs, resolves the CLI from `git config testx.cli`, then `node_modules/.bin/testx`, then `PATH`, and must refuse hooks paths outside the repository (`core.hooksPath` shared with other repositories).
- Case files use lowercase English hyphenated names and must stay canonically formatted (`testx fmt --check`).
- Every `meta` namespace used in a case must be declared with an inline JSON Schema in an applicable `.testx.yaml` (its directory or an ancestor); undeclared namespaces and schema violations are errors.
- Changed Markdown, TypeScript, and YAML must pass Prettier; case files use `testx fmt` instead, while `.testx.yaml` metadata/config files use Prettier. TypeScript must pass ESLint and related unit tests.
- The pre-commit hook runs these checks on staged files and re-stages automatic fixes; do not bypass it with `--no-verify`. Index maintenance is not part of `scripts/pre-commit-check.ts`: it comes from the `testx testxify hook install` block in the same hook file.
