# Development

## Environment and scripts

- Runtime: Node.js `>= 24` (verified on 24 and 26)
- Development: `.nvmrc` pins the latest LTS (26), and `@types/node` is locked to the minimum supported major (24) to avoid using APIs only available in newer versions
- Package manager: pnpm 10 (see `packageManager` field)
- TypeScript 7 (native compiler)

```bash
nvm use            # switch to Node 26 for development
pnpm install
pnpm build         # emit dist/ (CLI + Vite-built testxify web UI and CDN bundle)
pnpm build:web     # build the React + TypeScript testxify browser UI with Vite
pnpm build:web:cdn # build the embeddable testxify.js / testxify.css into dist/testxify/cdn/
pnpm test          # build the web UI and run unit tests
pnpm test:e2e      # build dist/ and run CLI end-to-end tests
pnpm typecheck     # type-check src + tests + web frontend
pnpm lint          # lint TypeScript with ESLint
pnpm format        # format Markdown / TypeScript / YAML with Prettier
pnpm format:check  # check formatting without writing
pnpm hooks:install # activate the repository pre-commit hook
pnpm testxify      # serve the viewer for the current repository (pass --review for local diff comments)
pnpm testx <cmd>   # run the CLI from source, e.g. pnpm testx validate
```

During development you can run the source directly (Node supports TS natively): `node src/cli.ts validate`.

The project builds with the TypeScript 7 native compiler. Because `typescript-eslint` does not support TypeScript 7 yet, the lint toolchain lives in the isolated `tools/lint` workspace package, pinned to TypeScript 5.9; the root `eslint.config.js` loads it from there.

## Directory conventions

```
schema/case@1.schema.json     # Case JSON Schema (single source of truth)
schema/dir@1.schema.json      # Directory metadata/config JSON Schema (single source of truth)
schema/review-store@1.schema.json     # Review store pointer-only index JSON Schema (ranges, rounds)
schema/review-range@1.schema.json     # Review range snapshot metadata + drafts JSON Schema
schema/review-round@1.schema.json     # Review round JSON Schema (comments, anchors, anchor statuses, replies, change refs)
schema/review-change@1.schema.json    # Range-level change snapshot JSON Schema
schema/review-feedback@1.schema.json  # Exported review feedback JSONL record JSON Schema
src/                          # CLI and core library by layer; tests colocated as *.test.ts
  cli.ts                      # thin CLI entry point and command dispatch
  commands/                   # one module per CLI command plus shared output/exit helpers (including review.ts)
  core/                       # DSL-neutral logic: diagnostics, YAML profile parser, schema, validation, canonical formatting, YAML position lookup, id helpers, constants
  repo/                       # filesystem and Git access: root discovery, case/metadata loading, Git revision adapter, Git setup/hooks helpers
  diff/                       # semantic diff and three-way merge engine
  testxify/                   # viewer, semantic diff review server, and local review store (server.ts, index.ts, hook.ts, review.ts)
    web/                      # React 19 + TypeScript testxify frontend (main.tsx, embed.tsx, App.tsx, i18n.ts, locales/, components/, source/, styles.css) built by Vite into dist/testxify/web/ (embeddable bundle: dist/testxify/cdn/)
  testdata/                   # YAML fixtures used by validate.test.ts
skills/testx-review/          # agent skill for processing diff review rounds through `testx review`
vite.config.ts                # Vite config for the testxify browser UI and the CDN bundle (root src/testxify/web, output dist/testxify/web; --mode cdn builds the library/IIFE bundle with fixed testxify.js / testxify.css names, @testxify/source -> embed.ts, output dist/testxify/cdn)
e2e/                          # end-to-end CLI tests against the built dist/cli.js
uat/                          # agent-driven user acceptance tests (see uat/README.md); uat/scripts/ holds tracked case helpers; uat/.runs/ is local and gitignored
examples/**/*.testx.yaml      # sample cases, one case per file
**/.testx.yaml                # directory metadata/config; the outermost one marks the repo root
.testx/index.json             # generated case index for the embedded frontend (testx testxify index)
index.html                    # GitHub Pages entry page for the embedded viewer (loads the jsDelivr CDN bundle)
index.local.html              # local preview page for the embedded viewer (loads the locally built dist/testxify/cdn/ bundle)
.nojekyll                     # disables Jekyll on branch-based GitHub Pages so .testx/ is served
.github/workflows/            # ci.yml (tests) and publish.yml (tests + npm release)
.gitattributes                # registers *.testx.yaml with the testx merge driver
scripts/pre-commit-check.ts   # staged-file formatting, lint, and related unit tests
.githooks/pre-commit          # git hook entry point
tools/lint/                   # isolated ESLint toolchain (see Environment)
```

Every `.testx.yaml` file is directory metadata and marks its directory as a case directory; it is never treated as a case file. The repository root is the directory of the outermost `.testx.yaml` found by searching upward; if none is found, the current directory is used. Scanning skips `node_modules`, `.git`, `dist`, `build`, `coverage`, `tmp`, hidden directories, and similar directories.

## Pre-commit check

Activate the hook once per clone:

```bash
pnpm hooks:install # git config core.hooksPath .githooks && git config testx.cli "node src/cli.ts"
```

`.githooks/pre-commit` runs `scripts/pre-commit-check.ts --staged`. For staged files it:

1. Formats changed Markdown / TypeScript / YAML files with Prettier. Case files are formatted with `testx fmt` instead so the canonical DSL format stays authoritative; `.testx.yaml` metadata/config files are plain YAML and use Prettier.
2. Lints changed TypeScript files with ESLint (`--fix`) and reports any remaining errors.
3. Runs unit tests related to changed `src/` files. If a changed source file has no colocated `*.test.ts`, the full unit test suite runs.

Files fixed by formatting or lint are re-staged automatically; the commit is blocked if lint errors or test failures remain. Run `pnpm pre-commit-check` manually to check staged files (or working-tree changes when nothing is staged).

The same hook file also carries the block installed by `testx testxify hook install`, which keeps `.testx/index.json` up to date before `scripts/pre-commit-check.ts` runs.

## CI, npm release, and GitHub Pages

`.github/workflows/ci.yml` runs on pull requests, pushes to `main`, and manual dispatches. It runs on Node 24 and 26 and executes:

- `pnpm typecheck`, `pnpm lint`, and `pnpm format:check`
- `node src/cli.ts validate` and `node src/cli.ts fmt --check`
- `pnpm test` (unit tests) and `pnpm test:e2e` (build + end-to-end tests)
- `node dist/cli.js testxify index --check` (rejects a stale `.testx/index.json`)

`.github/workflows/publish.yml` runs the same checks and then publishes the npm package `@qtacore/testx` (including the CDN bundle under `dist/testxify/cdn/`) when a `v*` tag is pushed or the workflow is dispatched manually. The tag must match the `version` in `package.json` (`v0.1.0` for `0.1.0`). Publishing uses npm Trusted Publishing (GitHub Actions OIDC with `id-token: write`, workflow filename `publish.yml` and repository `qtacore/testx`), so there is no npm token secret; provenance is generated automatically. jsDelivr then serves the bundle automatically from the npm package, for example `https://cdn.jsdelivr.net/npm/@qtacore/testx@0/dist/testxify/cdn/testxify.js`. The Trusted Publisher is configured on npmjs.com under the package's **Settings → Trusted publishing**; once OIDC publishing is verified, enable **Settings → Publishing access → Require two-factor authentication and disallow tokens** and revoke any old publish tokens.

GitHub Pages serves this repository directly from the `main` branch root. Enable it once under **Settings → Pages → Build and deployment**: **Source** = **Deploy from a branch**, **Branch** = `main`, folder = `/ (root)`. The site is then available at <https://qtacore.github.io/testx/>. The root `.nojekyll` file keeps Jekyll from skipping the `.testx/` directory so `.testx/index.json` stays reachable. The root `index.html` loads the bundle through jsDelivr's semver range `@qtacore/testx@0`, so publishing a new `0.x` release automatically serves it without editing the page; switch the range to `@1` when the package reaches 1.0. jsDelivr caches range URLs, so a freshly published release can take a while to appear (a purge request to `https://purge.jsdelivr.net/npm/@qtacore/testx@0/dist/testxify/cdn/testxify.js` and the CSS equivalent can force it).

## User acceptance tests (UAT)

The repository manages its own agent-driven UAT under `uat/`. Cases live in `uat/cases/**/*.testx.yaml` and cover acceptance journeys that are not suitable for e2e automation; the dedicated executor agent defined by `uat/AGENTS.md` executes them against a target revision and records evidence and reports under `uat/.runs/`. Cases that need generated fixtures or capture tooling use tracked helper scripts under `uat/scripts/` (for example `uat/scripts/diff-review/` for the diff review consistency case), which still write all generated files under the run directory. See `uat/README.md` for scope, authoring, and run conventions.
