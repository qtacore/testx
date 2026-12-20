# TestX - Agent Guide

## Project purpose

TestX is an AI-agent-friendly "test cases as code" tool. Test cases are stored in the repository as structured `.testx.yaml` files (TestX DSL, `case@1`) and managed with the `testx` CLI (validate, fmt, show, schema, new case). The DSL is decentralized, Git-friendly, and self-validating.

## Language

Use English only for code, comments, documentation, CLI messages, test data, and commit messages. The only exception is the localized Web UI copy in `src/testxify/web/locales/` (for example `zh-cn.ts`), which holds translated UI text.

## Environment and commands

- Node.js `>= 24`, pnpm 10, TypeScript 7 (native compiler); `.nvmrc` pins Node 26 for development.
- `pnpm install` - install dependencies
- `pnpm build` - build `dist/` (CLI, Vite-built testxify web UI, and CDN bundle)
- `pnpm build:web` - build the React + TypeScript testxify browser UI with Vite into `dist/testxify/web/`
- `pnpm build:web:cdn` - build the embeddable `testxify.js` / `testxify.css` into `dist/testxify/cdn/`
- `pnpm test` - build the web UI and run unit tests (`node --test`)
- `pnpm test:e2e` - build `dist/` and run end-to-end CLI tests
- `pnpm typecheck` - type-check source, tests, and web frontend
- `pnpm lint` / `pnpm lint:fix` - check / fix TypeScript with ESLint
- `pnpm format` / `pnpm format:check` - format / verify Markdown, TypeScript, and YAML with Prettier
- `pnpm pre-commit-check` - format, lint, and test changed files (staged files, or working tree when nothing is staged)
- `pnpm hooks:install` - activate the repository pre-commit hook (`core.hooksPath` and `testx.cli`)
- `node src/cli.ts <command>` - run the CLI from source during development
- `pnpm testxify [path] [--port=<port>]` - rebuild the testxify web UI and serve the read-only viewer for the repository (source CLI)

## Code layout

- `src/` - CLI and core library, organized by layer; unit tests are colocated as `*.test.ts`:
  - `src/cli.ts` - thin CLI entry point and command dispatch.
  - `src/commands/` - one module per CLI command plus shared output/exit helpers.
  - `src/core/` - DSL-neutral logic: diagnostics, YAML profile parser, schema, validation rules, canonical formatting, YAML position lookup, id helpers, and shared constants.
  - `src/repo/` - filesystem and Git repository access: root discovery, case/metadata loading, Git revision adapter.
  - `src/diff/` - semantic diff and three-way merge engine.
  - `src/testxify/` - read-only local viewer and semantic diff review server (`server.ts`, repository index builder and `.testx/index.json` writer `index.ts`, pre-commit hook installer `hook.ts`), plus the React 19 + TypeScript browser frontend under `web/` (`main.tsx`, `embed.tsx`, `App.tsx`, `i18n.ts`, `locales/`, `components/`, `source/`, `styles.css`) built by Vite into `dist/testxify/web/`. `web/source/` holds the data-source modules selected by the `@testxify/source` alias: `api.ts` for the served UI and `embed.ts` for the embeddable CDN bundle. The Web UI is localized with i18next (`en` and `zh-CN`), auto-detected from `?lang=`, `localStorage` (`testxify.locale`), or the browser language; keep `locales/en.ts` and `locales/zh-cn.ts` keys in sync (enforced by the `TranslationShape` type) and leave case data, DSL enum values, and server error messages untranslated.
- `src/testdata/` - YAML fixtures used by `validate.test.ts`.
- `e2e/` - end-to-end CLI smoke tests that invoke the built `dist/cli.js` against temporary repositories.
- `schema/case@1.schema.json` - single source of truth for the case format.
- `schema/dir@1.schema.json` - single source of truth for `.testx.yaml` directory metadata/config.
- `examples/**/*.testx.yaml` - sample cases, one case per file.
- `.testx.yaml` - directory metadata/config (`title`, `description`, optional `meta` namespace schemas); must declare `schema: testx/dir@1` and is validated by `schema/dir@1.schema.json`. Every `.testx.yaml` marks its directory as a case directory, and the outermost one marks the repository root.
- `.testx/index.json` - generated case index consumed by the embedded frontend (`testx testxify index`); deterministic, committed, and kept fresh by the pre-commit hook.
- `index.html` - repository root page for the embedded `testxify` viewer; loads the jsDelivr CDN bundle through the semver range `@qtacore/testx@0` (switch to `@1` at 1.0) with relative data paths so GitHub Pages project subpaths work and new 0.x releases are picked up without editing the page.
- `index.local.html` - local preview page for the embedded `testxify` viewer; loads the locally built `dist/testxify/cdn/testxify.js` / `testxify.css` (run `pnpm build:web:cdn`, then serve the repository root over HTTP). Never referenced by GitHub Pages and never loadable via `file://`; keep it in sync with `index.html` except for the bundle URLs.
- `.nojekyll` - required at the repository root because GitHub Pages serves `main` directly from `/ (root)`; without it Jekyll skips `.testx/` and `.testx/index.json` returns 404.
- `.github/workflows/ci.yml` - GitHub Actions CI on pull requests, pushes to `main`, and manual dispatches (Node 24 and 26): typecheck, lint, Prettier check, case validation/format check, unit tests, e2e tests, and `testxify index --check`.
- `.github/workflows/publish.yml` - runs the same checks and publishes `@qtacore/testx` to npm on `v*` tags (tag must match `package.json` version) or manual dispatch using npm Trusted Publishing (GitHub Actions OIDC, `id-token: write`, workflow filename `publish.yml`, repository `qtacore/testx`), with no npm token secret and automatic provenance; jsDelivr serves `dist/testxify/cdn/` from the published package. The npm name `testx` is taken by another project, so the package stays scoped as `@qtacore/testx` (the CLI binary remains `testx`). Do not reintroduce a long-lived publish token; the npm Trusted Publisher configuration lives on npmjs.com (package Settings → Trusted publishing).
- `src/diff/diff.ts`, `src/diff/merge.ts`, `src/repo/git.ts` - semantic diff, three-way merge, and Git revision adapter used by `testx diff` / `testx merge-driver`.
- `.gitattributes` - registers `*.testx.yaml` with the `testx` Git merge driver.
- `scripts/pre-commit-check.ts` - pre-commit check for changed files; invoked by `.githooks/pre-commit`.
- `vite.config.ts` - Vite build config for the testxify web frontend (`root` `src/testxify/web`, output `dist/testxify/web`); `--mode cdn` builds the embeddable bundle (library/IIFE output, fixed `testxify.js` / `testxify.css` names, `@testxify/source` -> `embed.ts`, output `dist/testxify/cdn`).
- `tools/lint/` - isolated lint toolchain pinned to TypeScript 5.9 for `typescript-eslint` (the project build uses TypeScript 7).

## Code requirements

- Use strict ESM TypeScript (NodeNext); keep `.ts` import extensions and avoid `any`.
- Keep behavior changes covered by tests; run `pnpm test` and `pnpm typecheck` before finishing.
- Error codes are a stable contract: only add new codes, never rename or reuse retired ones.
- Change the JSON Schema together with validation logic; the schema is the source of truth.
- Preserve format idempotence and the round-trip safety check in `fmt`.
- Do not edit `dist/` by hand; regenerate it with `pnpm build`.
- `testxify` browser frontend lives in `src/testxify/web/` as a React 19 + TypeScript app with CSS, bundled by Vite; do not add handwritten JS under `assets/`. `src/testxify/server.ts` serves the built files from `dist/testxify/web/` (run `pnpm build:web` or `pnpm build` after frontend changes).
- `testxify` is read-only for now; do not add write endpoints without an explicit design for `serve --write`.
- The embedded bundle (`pnpm build:web:cdn`) runs in a repository's own `index.html` with no Git and no API: keep it read-only, hide the Review tab through `supportsDiff`, and keep `api.ts` and `embed.ts` exporting the same surface (`fetchIndex`, `fetchCaseText`, `fetchDiff`, `supportsDiff`). It reads the committed `.testx/index.json`, so `testx testxify index` must keep writing a deterministic file (no timestamp, no local directory name) and `--check` must stay able to detect staleness.
- `testx testxify hook install` writes a marked block into the repository's effective hooks directory, inserts it before any `exec` line so it still runs, resolves the CLI from `git config testx.cli`, then `node_modules/.bin/testx`, then `PATH`, and must refuse hooks paths outside the repository (`core.hooksPath` shared with other repositories).
- Case files use lowercase English hyphenated names and must stay canonically formatted (`testx fmt --check`).
- Every `meta` namespace used in a case must be declared with an inline JSON Schema in an applicable `.testx.yaml` (its directory or an ancestor); undeclared namespaces and schema violations are errors.
- Changed Markdown, TypeScript, and YAML must pass Prettier; case files use `testx fmt` instead, while `.testx.yaml` metadata/config files use Prettier. TypeScript must pass ESLint and related unit tests.
- The pre-commit hook runs these checks on staged files and re-stages automatic fixes; do not bypass it with `--no-verify`. Index maintenance is not part of `scripts/pre-commit-check.ts`: it comes from the `testx testxify hook install` block in the same hook file.
