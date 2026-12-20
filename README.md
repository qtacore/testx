# TestX

An AI-agent-friendly test management tool built on **test cases as code**.

Cases and plans live in the repository as structured files (TestX DSL), making them naturally decentralized, Git-versionable, and readable, writable, and self-validating for AI coding agents.

Current stage: DSL v0 + `testx` CLI (validate / fmt / show / schema / new case / diff / merge-driver / testxify).

Live viewer: <https://qtacore.github.io/testx/> (the embedded `testxify` UI browsing the example cases on GitHub Pages).

## Environment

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
pnpm testxify      # serve the read-only viewer for the current repository
```

During development you can run the source directly (Node supports TS natively): `node src/cli.ts validate`.

The project builds with the TypeScript 7 native compiler. Because `typescript-eslint` does not support TypeScript 7 yet, the lint toolchain lives in the isolated `tools/lint` workspace package, pinned to TypeScript 5.9; the root `eslint.config.js` loads it from there.

## CI, npm release, and GitHub Pages

`.github/workflows/ci.yml` runs on pull requests, pushes to `main`, and manual dispatches. It runs on Node 24 and 26 and executes:

- `pnpm typecheck`, `pnpm lint`, and `pnpm format:check`
- `node src/cli.ts validate` and `node src/cli.ts fmt --check`
- `pnpm test` (unit tests) and `pnpm test:e2e` (build + end-to-end tests)
- `node dist/cli.js testxify index --check` (rejects a stale `.testx/index.json`)

`.github/workflows/publish.yml` runs the same checks and then publishes the npm package `@qtacore/testx` (including the CDN bundle under `dist/testxify/cdn/`) when a `v*` tag is pushed or the workflow is dispatched manually. The tag must match the `version` in `package.json` (`v0.1.0` for `0.1.0`). Publishing uses npm Trusted Publishing (GitHub Actions OIDC with `id-token: write`, workflow filename `publish.yml` and repository `qtacore/testx`), so there is no npm token secret; provenance is generated automatically. jsDelivr then serves the bundle automatically from the npm package, for example `https://cdn.jsdelivr.net/npm/@qtacore/testx@0/dist/testxify/cdn/testxify.js`. The Trusted Publisher is configured on npmjs.com under the package's **Settings → Trusted publishing**; once OIDC publishing is verified, enable **Settings → Publishing access → Require two-factor authentication and disallow tokens** and revoke any old publish tokens.

GitHub Pages serves this repository directly from the `main` branch root. Enable it once under **Settings → Pages → Build and deployment**: **Source** = **Deploy from a branch**, **Branch** = `main`, folder = `/ (root)`. The site is then available at <https://qtacore.github.io/testx/>. The root `.nojekyll` file keeps Jekyll from skipping the `.testx/` directory so `.testx/index.json` stays reachable. The root `index.html` loads the bundle through jsDelivr's semver range `@qtacore/testx@0`, so publishing a new `0.x` release automatically serves it without editing the page; switch the range to `@1` when the package reaches 1.0. jsDelivr caches range URLs, so a freshly published release can take a while to appear (a purge request to `https://purge.jsdelivr.net/npm/@qtacore/testx@0/dist/testxify/cdn/testxify.js` and the CSS equivalent can force it).

## Directory conventions

```
schema/case@1.schema.json     # Case JSON Schema (single source of truth)
schema/dir@1.schema.json      # Directory metadata/config JSON Schema (single source of truth)
src/                          # CLI and core library by layer (commands/, core/, repo/, diff/, testxify/); tests colocated
  testxify/web/               # React 19 + TypeScript testxify frontend (main.tsx, embed.tsx, App.tsx, i18n.ts, locales/, components/, source/, styles.css) built by Vite into dist/testxify/web/ (embeddable bundle: dist/testxify/cdn/)
vite.config.ts                # Vite config for the testxify browser UI and the CDN bundle
e2e/                          # end-to-end CLI tests against the built dist/cli.js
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

Every `.testx.yaml` file is directory metadata and marks its directory as a case directory; it is never treated as a case file. The repository root is the directory of the outermost `.testx.yaml` found by searching upward; if none is found, the current directory is used. Scanning skips `node_modules`, `.git`, `dist`, hidden directories, and similar directories.

## TestX DSL (case@1)

```yaml
schema: testx/case@1
id: 991ed8ae-07fd-47f7-aaa0-5159454bae0b # immutable UUID; moving the file does not change it
title: Login succeeds with valid credentials
status: active # draft | active | deprecated
priority: P0 # P0 | P1 | P2 | P3
owner: eeelin
tags: # unordered set, sorted when formatted
  - auth
  - smoke
preconditions:
  - Account is registered and not locked
steps: # ordered and order-sensitive
  - action: Open /login
    expect: Show username and password inputs
meta: # organization extension area, keyed by namespace
  requirement: PROJ-1234
```

Required: `schema`, `id`, `title`, `steps`. `id` is generated as a UUID (`testx new case`). Undefined fields are not allowed at the top level or inside steps; extension fields always go under `meta.<namespace>`. See `schema/case@1.schema.json` and `schema/dir@1.schema.json` for the full constraints, or run `testx schema case` / `testx schema dir`.

`tags` and `meta` serve different purposes:

- `tags` are flat, constrained labels (`[a-z0-9-]`, unique) for classification, filtering, and selection (e.g. `auth`, `smoke`).
- `meta` is a namespace-keyed extension area for structured organization data (e.g. requirement links, Jira metadata) defined outside the core schema. Every namespace used in a case must be declared in an applicable `.testx.yaml` (its directory or an ancestor).

## Directory metadata and configuration (`.testx.yaml`)

Every `.testx.yaml` file is validated against `schema/dir@1.schema.json`, describes its directory, and may declare `meta` namespaces. Any directory containing `.testx.yaml` is a case directory; the outermost `.testx.yaml` marks the repository root:

```yaml
schema: testx/dir@1
title: Project test cases
description: All cases for the project
meta:
  requirement:
    description: Requirement identifier from the issue tracker
    schema:
      type: string
      pattern: '^[A-Z]+-[0-9]+$'
```

- `schema`: required version header, fixed to `testx/dir@1`; full constraints are defined in `schema/dir@1.schema.json` (or run `testx schema dir`).
- `title` / `description`: optional directory metadata.
- `meta`: optional map of allowed `meta` namespaces for cases in this directory and its subdirectories. Each namespace key must match `^[a-z][a-z0-9-]*$` and contains:
  - `description` (optional string)
  - `schema` (required inline JSON Schema 2020-12 used to validate `meta.<namespace>` values; external schema files may be supported later)

Declarations in the root `.testx.yaml` apply to the whole repository; a closer `.testx.yaml` overrides declarations from ancestors for its own subtree. Undeclared namespaces in a case fail validation with `TX301`; values that do not satisfy the namespace schema fail with `TX302`. Invalid `.testx.yaml` metadata, configuration, or namespace schema definitions fail with `TX011`. The former `testx/config@1` root config schema is retired; all `.testx.yaml` files now use `testx/dir@1`.

### YAML Profile (strict subset)

Parsed as YAML 1.2 with additional restrictions: no multi-document files, no anchors/aliases, no explicit tags, no duplicate keys, no tab indentation, and no non-mapping root. There is only one reason for these rules: such features make field-level merges and semantic diffs unpredictable.

Watch YAML implicit types: `1.10` is parsed as the number `1.1`; quote values when you need a string.

## CLI

```bash
testx validate [path...] [--format=json]   # profile / schema / semantic / repository checks
testx fmt [path...] [--check]              # canonical formatting; --check only reports
testx show <case id> [--brief] [--format=json]
testx new case --title=<title> [--dir=examples/auth] [--id=<uuid>] [--tag=auth] [--priority=P1]
testx diff <base>..<head> [--format=json]  # semantic diff between two Git revisions (INDEX / WORKTREE supported)
testx merge-driver <base> <ours> <theirs>  # Git merge driver entry point
testx schema [case|dir]                    # print JSON Schema
testx testxify [path] [--host=...] [--port=...]  # serve the read-only viewer and diff review UI
testx testxify index [path] [--check] [--format=json]  # write .testx/index.json for the embedded frontend
testx testxify hook install|uninstall [path]      # pre-commit hook that keeps .testx/index.json up to date
```

Exit codes: `0` success; `1` validation failed, `--check` found differences, or a merge driver reported conflicts; `2` usage or runtime error.

### What `fmt` does

Fixes field order, fixes step field order, sorts tags, normalizes flow style to block style, unifies indentation and line breaks, and disables auto line wrapping. The goal is that changes without semantic differences produce no diff. Comments are preserved; before writing back, the output is re-parsed and compared value-by-value with the original data, and the change is discarded on mismatch.

## Semantic diff and merge

`testx diff <base>..<head>` reads case files at both Git revisions and emits a semantic diff; `--format=json` returns a stable structure with `added`, `removed`, `modified`, and `formatOnly` arrays plus a `summary`. Modified entries report field changes, tag additions/removals, step changes (`added` / `removed` / `modified` / `reordered`), and `fromFile` when a case id moved to a different path. `base...head` resolves `base` to the merge-base commit. Two reserved pseudo revisions compare uncommitted work: `INDEX` reads the staging area (for example `HEAD..INDEX` shows staged changes) and `WORKTREE` reads case files from the working tree, including untracked non-ignored `.testx.yaml` files (for example `HEAD..WORKTREE` shows all uncommitted changes and `INDEX..WORKTREE` shows unstaged changes). `...` is not supported with `INDEX` or `WORKTREE`. Formatting-only differences are listed separately and never reported as semantic changes.

`testx merge-driver %O %A %B` implements a three-way field-level merge for Git:

- Top-level fields and step fields merge per key; both sides changing the same field differently is a conflict.
- `tags` merge as a three-way set.
- `steps` merge by position; edits to different steps or different fields of the same step merge cleanly, while conflicting edits, conflicting insertions, or deletion-versus-edits at the same position are conflicts.
- Formatting-only differences never conflict, and clean output is canonically formatted.
- On conflict, non-conflicting changes are merged, conflicting fields keep ours, conflicts are reported with case id, path, step index, and field (JSON with `--format=json`), and the driver exits 1 so Git marks the file conflicted.

Clean merges pass `validate` and `fmt --check`. Enable the driver once per clone (the repository already ships `.gitattributes` with `*.testx.yaml merge=testx`):

```bash
git config merge.testx.name "TestX field-level merge"
git config merge.testx.driver "testx merge-driver %O %A %B"
```

### Error codes

Error codes are a stable contract: only add new codes, never change existing ones.

| Code  | Meaning                                                     |
| ----- | ----------------------------------------------------------- |
| TX001 | Failed to read file                                         |
| TX002 | YAML syntax error                                           |
| TX003 | File contains multiple documents                            |
| TX004 | Anchor or alias used                                        |
| TX005 | Explicit tag used                                           |
| TX006 | Duplicate key                                               |
| TX007 | Root node is not a mapping                                  |
| TX008 | File is empty                                               |
| TX010 | Retired (reserved); use TX011                               |
| TX011 | Invalid `.testx.yaml` metadata/config                       |
| TX10x | Schema constraint not satisfied (see below)                 |
| TX201 | Retired (reserved); steps no longer have ids                |
| TX202 | Duplicate case id within the repository                     |
| TX203 | Case has no assertions (warning)                            |
| TX204 | Field has leading or trailing whitespace (warning)          |
| TX205 | File name violates naming convention (warning)              |
| TX206 | Placeholder content left (warning)                          |
| TX301 | Meta namespace not declared in any applicable `.testx.yaml` |
| TX302 | Meta value does not match its namespace schema              |
| TX901 | Format round-trip check failed (change discarded)           |
| TX902 | File is not canonically formatted (`fmt --check`)           |

Schema detail: TX101 missing required field, TX102 undefined field, TX103 type mismatch, TX104 enum violation, TX105 constant mismatch, TX106 pattern mismatch, TX107 count/length constraint violated, TX108 invalid `meta` key name, TX100 other.

Diagnostics include file, line/column, JSON Pointer path, and a fix hint. `--format=json` emits a stable structure for agent consumption.

## Visualization and review (`testxify`)

`testx testxify [path] [--host=127.0.0.1] [--port=4173]` (or `pnpm testxify [path] --port=4173` from a clone, which rebuilds the browser UI first) starts a local read-only web UI. The browser frontend is a React 19 + TypeScript app under `src/testxify/web/` bundled with Vite into `dist/testxify/web/`; the server serves those built assets, raw case files, and a small API over the repository:

- **Browse**: case tree grouped by directory, lazy-loaded case parsing per directory, case detail rendering (steps, preconditions, tags, metadata), and filtering by status, priority, tag, and free text. The browser parses `.testx.yaml` files with the bundled `yaml` browser build.
- **Review diff**: pick a quick preset from the range dropdown (uncommitted, staged, unstaged, last commit) or enter a custom Git range (`base..head` or `base...head`) to browse changed cases in a changed-case tree grouped by directory and status (added, modified, removed, format-only). `INDEX` compares the staging area and `WORKTREE` the working tree (`HEAD..INDEX`, `HEAD..WORKTREE`, `INDEX..WORKTREE`). Selecting a case renders it in the case view with inline highlights for changed fields, tags, preconditions, and steps; the diff API includes parsed base/head case data for this rendering. The active view and diff range are reflected in the URL (`?view=review&range=HEAD..INDEX`), so links are shareable and browser back/forward navigates between views and ranges.
- **Performance**: only directory metadata and case paths are listed up front; case contents load per directory on demand.
- **Read-only**: writing edits back (`serve --write`) is intentionally not implemented yet; cases stay edited through Git and `testx fmt`.
- **Localization**: the UI supports English and Simplified Chinese (`zh-CN`), picked from `?lang=`, the `testxify.locale` localStorage key, or the browser language, and switchable from the page header. Case data and DSL enum values stay untranslated.

The server binds to `127.0.0.1` by default. `--port=0` picks a free port and `--format=json` prints the startup summary as JSON.

### Embed in a repository (docsify-style)

The same frontend also ships as a self-mounting bundle: `pnpm build:web:cdn` writes `dist/testxify/cdn/testxify.js` and `dist/testxify/cdn/testxify.css`. A repository needs two things to publish a browsable case viewer on GitHub Pages or any static host.

1. An `index.html` at the repository root that loads the bundle:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Test cases</title>
    <link
      rel="stylesheet"
      href="https://cdn.jsdelivr.net/npm/@qtacore/testx@<version>/dist/testxify/cdn/testxify.css"
    />
  </head>
  <body>
    <div id="testxify"></div>
    <script src="https://cdn.jsdelivr.net/npm/@qtacore/testx@<version>/dist/testxify/cdn/testxify.js"></script>
  </body>
</html>
```

The package is published as `@qtacore/testx`, and jsDelivr serves its files from npm. External repositories embedding the viewer should pin an explicit version in the CDN URLs; this repository's own `index.html` intentionally uses the `@0` semver range so its Pages site follows new 0.x releases automatically. For CLI use, run `npx @qtacore/testx <command>` or install it globally with `npm install -g @qtacore/testx` (the installed binary is still named `testx`).

2. A generated index, committed to the repository:

```bash
testx testxify index          # write .testx/index.json
testx testxify index --check  # exit 1 when the file is stale (use it in CI)
testx testxify hook install   # keep the index up to date on every commit
```

Then enable GitHub Pages for the branch. This repository uses branch deployment: `main` at `/ (root)`, with the root `.nojekyll` file committed. Notes:

- **Data base**: the bundle reads `.testx/index.json` and the case files relative to the page directory, so `index.html` belongs at the repository root. Put the page elsewhere, or serve the cases from another path, with `<script src="..." data-base="../">`.
- **`.testx/` on GitHub Pages**: Jekyll skips dot-directories, so an empty `.nojekyll` file at the published root is required with branch-based deployment; otherwise `.testx/index.json` returns 404. Deploying with GitHub Actions instead would not run Jekyll.
- **No review diff**: the browser has no Git access, so the Review tab is hidden; browsing, filtering, and localization behave like the served UI.
- **Local preview**: run `pnpm build:web:cdn`, serve the repository root over HTTP (for example `python3 -m http.server 4175 --bind 127.0.0.1`), and open `index.local.html`. It is a copy of `index.html` that loads the locally built `dist/testxify/cdn/testxify.js` / `testxify.css` instead of jsDelivr, so it cannot be served from GitHub Pages (where `dist/` is not published).
- **Read-only**, and it needs HTTP: `file://` cannot fetch the index or the case files.
- **Deterministic index**: `.testx/index.json` carries no timestamp and no local directory name, so regenerating it changes the file only when the cases changed. The pre-commit hook regenerates and re-stages it whenever a commit touches a `*.testx.yaml` or `.testx.yaml` file.
- **Hook installation**: `testx testxify hook install` writes a marked block into the hooks directory git actually uses, inserting it before any `exec` line so it still runs, and `testx testxify hook uninstall` removes only that block. It refuses hooks paths shared with other repositories (`core.hooksPath` pointing outside the repository); set a repository-local path first, for example `git config core.hooksPath .githooks`.
- **CLI lookup in the hook**: the block runs `git config testx.cli` first (for example `git config testx.cli "node src/cli.ts"` in a checkout without an installed binary), then `node_modules/.bin/testx`, then `testx` on `PATH`.

The data source is selected by the `@testxify/source` alias in `vite.config.ts`: `src/testxify/web/source/api.ts` for the served UI and `src/testxify/web/source/embed.ts` for the embedded bundle. Both expose the same `fetchIndex` / `fetchCaseText` / `fetchDiff` / `supportsDiff` surface.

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

## Roadmap

1. `testxify`: visualization and review view (read-only done; optional write mode later)
2. Test plans and reference integrity validation
3. Agent skills and migration importers

See [docs/plan.md](docs/plan.md) for the detailed plan, decisions, and acceptance criteria.
