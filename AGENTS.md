# TestX - Agent Guide

## Project purpose

TestX is an AI-agent-friendly "test cases as code" tool. Test cases are stored in the repository as structured `.testx.yaml` files (TestX DSL, `case@1`) and managed with the `testx` CLI (validate, fmt, show, schema, new case). The DSL is decentralized, Git-friendly, and self-validating.

## Language

Use English only for code, comments, documentation, CLI messages, test data, and commit messages.

## Environment and commands

- Node.js `>= 24`, pnpm 10, TypeScript 7 (native compiler); `.nvmrc` pins Node 26 for development.
- `pnpm install` - install dependencies
- `pnpm build` - build `dist/`
- `pnpm test` - run unit tests (`node --test`)
- `pnpm test:e2e` - build `dist/` and run end-to-end CLI tests
- `pnpm typecheck` - type-check source and tests
- `pnpm lint` / `pnpm lint:fix` - check / fix TypeScript with ESLint
- `pnpm format` / `pnpm format:check` - format / verify Markdown, TypeScript, and YAML with Prettier
- `pnpm pre-commit-check` - format, lint, and test changed files (staged files, or working tree when nothing is staged)
- `pnpm hooks:install` - activate the repository pre-commit hook
- `node src/cli.ts <command>` - run the CLI from source during development

## Code layout

- `src/` - CLI and core library, organized by layer; unit tests are colocated as `*.test.ts`:
  - `src/cli.ts` - thin CLI entry point and command dispatch.
  - `src/commands/` - one module per CLI command plus shared output/exit helpers.
  - `src/core/` - DSL-neutral logic: diagnostics, YAML profile parser, schema, validation rules, canonical formatting, YAML position lookup, id helpers, and shared constants.
  - `src/repo/` - filesystem and Git repository access: root discovery, case/metadata loading, Git revision adapter.
  - `src/diff/` - semantic diff and three-way merge engine.
  - `src/testxify/` - planned visualization and review view (Stage 3).
- `src/testdata/` - YAML fixtures used by `validate.test.ts`.
- `e2e/` - end-to-end CLI smoke tests that invoke the built `dist/cli.js` against temporary repositories.
- `schema/case@1.schema.json` - single source of truth for the case format.
- `schema/dir@1.schema.json` - single source of truth for `.testx.yaml` directory metadata/config.
- `examples/**/*.testx.yaml` - sample cases, one case per file.
- `.testx.yaml` - directory metadata/config (`title`, `description`, optional `meta` namespace schemas); must declare `schema: testx/dir@1` and is validated by `schema/dir@1.schema.json`. Every `.testx.yaml` marks its directory as a case directory, and the outermost one marks the repository root.
- `src/diff/diff.ts`, `src/diff/merge.ts`, `src/repo/git.ts` - semantic diff, three-way merge, and Git revision adapter used by `testx diff` / `testx merge-driver`.
- `.gitattributes` - registers `*.testx.yaml` with the `testx` Git merge driver.
- `scripts/pre-commit-check.ts` - pre-commit check for changed files; invoked by `.githooks/pre-commit`.
- `tools/lint/` - isolated lint toolchain pinned to TypeScript 5.9 for `typescript-eslint` (the project build uses TypeScript 7).

## Code requirements

- Use strict ESM TypeScript (NodeNext); keep `.ts` import extensions and avoid `any`.
- Keep behavior changes covered by tests; run `pnpm test` and `pnpm typecheck` before finishing.
- Error codes are a stable contract: only add new codes, never rename or reuse retired ones.
- Change the JSON Schema together with validation logic; the schema is the source of truth.
- Preserve format idempotence and the round-trip safety check in `fmt`.
- Do not edit `dist/` by hand; regenerate it with `pnpm build`.
- Case files use lowercase English hyphenated names and must stay canonically formatted (`testx fmt --check`).
- Every `meta` namespace used in a case must be declared with an inline JSON Schema in an applicable `.testx.yaml` (its directory or an ancestor); undeclared namespaces and schema violations are errors.
- Changed Markdown, TypeScript, and YAML must pass Prettier; case files use `testx fmt` instead, while `.testx.yaml` metadata/config files use Prettier. TypeScript must pass ESLint and related unit tests.
- The pre-commit hook runs these checks on staged files and re-stages automatic fixes; do not bypass it with `--no-verify`.
