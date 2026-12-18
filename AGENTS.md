# TestX - Agent Guide

## Project purpose

TestX is an AI-agent-friendly "test cases as code" tool. Test cases are stored in the repository as structured `.testx.yaml` files (TestX DSL, `case@1`) and managed with the `testx` CLI (validate, fmt, show, schema, new case). The DSL is decentralized, Git-friendly, and self-validating.

## Language

Use English only for code, comments, documentation, CLI messages, test data, and commit messages. The only exception is the localized Web UI copy in `src/testxify/web/locales/` (for example `zh-cn.ts`), which holds translated UI text.

## Environment and commands

- Node.js `>= 24`, pnpm 10, TypeScript 7 (native compiler); `.nvmrc` pins Node 26 for development.
- `pnpm install` - install dependencies
- `pnpm build` - build `dist/` (CLI and Vite-built testxify web UI)
- `pnpm build:web` - build the React + TypeScript testxify browser UI with Vite into `dist/testxify/web/`
- `pnpm test` - build the web UI and run unit tests (`node --test`)
- `pnpm test:e2e` - build `dist/` and run end-to-end CLI tests
- `pnpm typecheck` - type-check source, tests, and web frontend
- `pnpm lint` / `pnpm lint:fix` - check / fix TypeScript with ESLint
- `pnpm format` / `pnpm format:check` - format / verify Markdown, TypeScript, and YAML with Prettier
- `pnpm pre-commit-check` - format, lint, and test changed files (staged files, or working tree when nothing is staged)
- `pnpm hooks:install` - activate the repository pre-commit hook
- `node src/cli.ts <command>` - run the CLI from source during development
- `pnpm testxify [path] [--port=<port>]` - rebuild the testxify web UI and serve the read-only viewer for the repository (source CLI)

## Code layout

- `src/` - CLI and core library, organized by layer; unit tests are colocated as `*.test.ts`:
  - `src/cli.ts` - thin CLI entry point and command dispatch.
  - `src/commands/` - one module per CLI command plus shared output/exit helpers.
  - `src/core/` - DSL-neutral logic: diagnostics, YAML profile parser, schema, validation rules, canonical formatting, YAML position lookup, id helpers, and shared constants.
  - `src/repo/` - filesystem and Git repository access: root discovery, case/metadata loading, Git revision adapter.
  - `src/diff/` - semantic diff and three-way merge engine.
  - `src/testxify/` - read-only local viewer and semantic diff review server (`server.ts`, index cache `index.ts`), plus the React 19 + TypeScript browser frontend under `web/` (`main.tsx`, `App.tsx`, `i18n.ts`, `locales/`, `components/`, `styles.css`) built by Vite into `dist/testxify/web/`. The Web UI is localized with i18next (`en` and `zh-CN`), auto-detected from `?lang=`, `localStorage` (`testxify.locale`), or the browser language; keep `locales/en.ts` and `locales/zh-cn.ts` keys in sync (enforced by the `TranslationShape` type) and leave case data, DSL enum values, and server error messages untranslated.
- `src/testdata/` - YAML fixtures used by `validate.test.ts`.
- `e2e/` - end-to-end CLI smoke tests that invoke the built `dist/cli.js` against temporary repositories.
- `schema/case@1.schema.json` - single source of truth for the case format.
- `schema/dir@1.schema.json` - single source of truth for `.testx.yaml` directory metadata/config.
- `examples/**/*.testx.yaml` - sample cases, one case per file.
- `.testx.yaml` - directory metadata/config (`title`, `description`, optional `meta` namespace schemas); must declare `schema: testx/dir@1` and is validated by `schema/dir@1.schema.json`. Every `.testx.yaml` marks its directory as a case directory, and the outermost one marks the repository root.
- `src/diff/diff.ts`, `src/diff/merge.ts`, `src/repo/git.ts` - semantic diff, three-way merge, and Git revision adapter used by `testx diff` / `testx merge-driver`.
- `.gitattributes` - registers `*.testx.yaml` with the `testx` Git merge driver.
- `scripts/pre-commit-check.ts` - pre-commit check for changed files; invoked by `.githooks/pre-commit`.
- `vite.config.ts` - Vite build config for the testxify web frontend (`root` `src/testxify/web`, output `dist/testxify/web`).
- `tools/lint/` - isolated lint toolchain pinned to TypeScript 5.9 for `typescript-eslint` (the project build uses TypeScript 7).

## Code requirements

- Use strict ESM TypeScript (NodeNext); keep `.ts` import extensions and avoid `any`.
- Keep behavior changes covered by tests; run `pnpm test` and `pnpm typecheck` before finishing.
- Error codes are a stable contract: only add new codes, never rename or reuse retired ones.
- Change the JSON Schema together with validation logic; the schema is the source of truth.
- Preserve format idempotence and the round-trip safety check in `fmt`.
- Do not edit `dist/` by hand; regenerate it with `pnpm build`.
- `testxify` browser frontend lives in `src/testxify/web/` as a React 19 + TypeScript app with CSS, bundled by Vite; do not add handwritten JS under `assets/`. `src/testxify/server.ts` serves the built files from `dist/testxify/web/` (run `pnpm build:web` or `pnpm build` after frontend changes). The optional `.testx/index.json` cache is generated by `testx testxify index` and is tracked by Git.
- `testxify` is read-only for now; do not add write endpoints without an explicit design for `serve --write`.
- Case files use lowercase English hyphenated names and must stay canonically formatted (`testx fmt --check`).
- Every `meta` namespace used in a case must be declared with an inline JSON Schema in an applicable `.testx.yaml` (its directory or an ancestor); undeclared namespaces and schema violations are errors.
- Changed Markdown, TypeScript, and YAML must pass Prettier; case files use `testx fmt` instead, while `.testx.yaml` metadata/config files use Prettier. TypeScript must pass ESLint and related unit tests.
- The pre-commit hook runs these checks on staged files and re-stages automatic fixes; do not bypass it with `--no-verify`.
