# Visualization and Review (`testxify`)

`testx testxify [path] [--host=127.0.0.1] [--port=4173] [--review]` (or `pnpm testxify [path] --port=4173` from a clone, which rebuilds the browser UI first) starts a local web UI. By default it is read-only; `--review` enables local diff review comments and agent handoff. The browser frontend is a React 19 + TypeScript app under `src/testxify/web/` bundled with Vite into `dist/testxify/web/`; the server serves those built assets, raw case files, and a small API over the repository:

- **Browse**: case tree grouped by directory, lazy-loaded case parsing per directory, case detail rendering (steps, preconditions, tags, metadata), and filtering by status, priority, tag, and free text. The browser parses `.testx.yaml` files with the bundled `yaml` browser build.
- **Review diff**: pick a quick preset from the range dropdown (uncommitted, staged, unstaged, last commit) or enter a custom Git range (`base..head` or `base...head`) to browse changed cases in a changed-case tree grouped by directory and status (added, modified, removed, format-only). Directory nodes are selectable to show the directory summary (its changed cases and `.testx.yaml` metadata changes), and `.testx.yaml` changes (title, description, `meta` schema, and other metadata fields) appear as directory metadata entries under the matching directory node. `INDEX` compares the staging area and `WORKTREE` the working tree (`HEAD..INDEX`, `HEAD..WORKTREE`, `INDEX..WORKTREE`). Selecting a case renders it in the case view with inline highlights for changed fields, tags, preconditions, and steps; selecting a directory metadata entry renders its added/removed content or changed fields. The diff API includes parsed base/head case and directory metadata data for this rendering. In review mode, hovering highlights diff sections and tree nodes, and each region exposes a comment badge (with a count when comments exist); right-clicking a tree node or highlighted section opens an inline comment composer near it, while clicking the badge toggles inline comments on block-level sections or opens the thread overlay on compact targets. The active view and diff range are reflected in the URL (`?view=review&range=HEAD..INDEX`, or `?view=issues&range=...` for the Issues tab), so links are shareable and browser back/forward navigates between views and ranges.
- **Review comments (opt-in)**: see [Local diff review comments](#local-diff-review-comments-opt-in).
- **Performance**: only directory metadata and case paths are listed up front; case contents load per directory on demand.
- **Read-only by default**: without `--review`, no review mutation endpoint is active and case files are never written by the server. Writing case edits back stays with agents, Git, and `testx fmt`.
- **Localization**: the UI supports English and Simplified Chinese (`zh-CN`), picked from `?lang=`, the `testxify.locale` localStorage key, or the browser language, and switchable from the page header. Case data and DSL enum values stay untranslated.

The server binds to `127.0.0.1` by default. `--port=0` picks a free port and `--format=json` prints the startup summary as JSON (`mode` is `read-only` or `review`).

## Local diff review comments (opt-in)

`testx testxify --review` (or `testx testxify serve --review`) enables a human–agent review loop on the semantic diff:

1. Start the server with `--review` and open the Review or Issues tab. The server refuses to start when `--host` is not loopback (`127.0.0.1`, `::1`, or `localhost`).
2. Pick a diff range. Hover a diff section or changed-case-tree node to highlight it and show its comment badge; right-click a tree node (directory, directory metadata entry, or case) or a highlighted diff section (the whole case, title, description, fields, tags, preconditions, steps and step fields, metadata, or other fields) to write a draft comment in a floating composer (optionally with a category and severity). Existing drafts and comments on block-level targets (the whole case, title, description, preconditions, metadata, steps, step fields, and other fields) are shown inline directly below the target and expanded by default; click the target's badge to collapse or expand the inline thread, or use Add comment in the thread header to open the composer. Compact targets (status, priority, owner, id, tags) and tree nodes open the thread overlay beside the target. Drafts can be edited or deleted and comments resolved or reopened in either place. The Issues tab is a full-width workspace organized by round and change: current drafts and submitted rounds (with older snapshots collapsed) are listed on the left, changes with comments are listed in the middle, and the selected change's drafts, comments, replies, and statuses are shown on the right. It can submit drafts as a round with an optional summary and open a change in the Review tab; changes without comments stay hidden behind a count note. Anchors capture the targeted side (`base` or `head`) and a content quote so they can be resolved without line numbers.
3. Submit the drafts as a round. Submitted rounds are immutable; new feedback creates a new round. The round stores the range string, the content snapshot ids (`snap-v1-<sha256>`), the resolved revision ids (commit SHA, `index`, or `worktree`), and references the range-level before/after case snapshots frozen into one file per change.
4. An agent claims the next submitted round through `testx review next` (optionally `--wait`, which watches the whole review store directory with recursive `fs.watch`, plus `--timeout` and `--agent`), edits the cases, runs `testx validate` and `testx fmt`, and replies to every comment with `testx review reply`. The `testx-review` skill (`skills/testx-review/SKILL.md`) documents this workflow.
5. The UI refreshes from the local store while open, so agent replies, status changes, and updated files appear without a full page reload. Agent replies never resolve a comment: a human confirms `resolved` or `reopened` on each comment. Each comment records an automatic anchor status: `valid`, `changed` (target still exists but its value differs from the frozen quote, shown as a UI hint only), `relocated` (step content moved to another index), or `outdated` (target/case/file missing or ambiguous). `outdated` comments are not auto-resolved and remain actionable for resolve/reopen/export.
6. Snapshots freeze the diff context, not the lifetime of comments. Each draft and round records the content snapshot where it was created, and `/api/diff` returns the resolved `rangeKey`, but changing content never hides active comments: drafts for the requested review range stay in the current drafts list even when their snapshot is older, and older-snapshot rounds stay in the current rounds list while any comment remains unresolved. Submitting resolves the range to the latest content snapshot, collects all active drafts for that range from earlier snapshots, and binds the immutable round to that snapshot. Only drafts from other review ranges appear in `historyDrafts`, and only fully resolved older-snapshot rounds appear in the separate outdated group (`historyRounds`), where they can still be reviewed and confirmed/reopened.
7. `testx review export` writes schema-versioned JSONL feedback records for later analysis.

The review record is a plain-file store in the repository's Git directory, `<git-dir>/testx/reviews/` (typically `.git/testx/reviews/`). It is written with a lock and atomic rename, is never committed, and is not touched by `testx testxify index` or the embedded bundle. `state.json` is a pointer-only index; the data is split into directories keyed by content snapshot pairs, never by mutable names such as `HEAD` or by the `index` / `worktree` source token:

- `state.json` — index of range and round directory pointers (`schema/review-store@1.schema.json`)
- `ranges/<baseSnapshot>..<headSnapshot>/range.json` — range metadata (snapshot ids and revision ids) and editable drafts (`schema/review-range@1.schema.json`); both `<baseSnapshot>` and `<headSnapshot>` are `snap-v1-<sha256>` hashes of the raw case and metadata bytes, while the original range string is kept for display. Because metadata (`.testx.yaml`) is included, changing metadata also starts a new snapshot range.
- `ranges/<baseSnapshot>..<headSnapshot>/changes/<file>.json` — one frozen changed-case or directory metadata snapshot per file at range level (`schema/review-change@1.schema.json`)
- `ranges/<baseSnapshot>..<headSnapshot>/rounds/<round-id>/round.json` — immutable round metadata, comments with anchor statuses, replies, claims, and change references (`schema/review-round@1.schema.json`)
- Exported feedback records use `schema/review-feedback@1.schema.json` (with `rangeKey`, snapshots, revisions, and `anchorStatus`)

Print the schemas with `testx schema review-store`, `testx schema review-range`, `testx schema review-round`, `testx schema review-change`, and `testx schema review-feedback`. Store reads and writes are validated against them. Stores from the earlier layout are not migrated; delete `<git-dir>/testx/reviews/` to start fresh.

Review routes are available only in review mode: `GET /api/review/state?range=...&rangeKey=...` returns drafts and rounds for the requested range plus `historyDrafts` / `historyRounds` (and a per-session token when enabled); drafts for the requested review range stay in `drafts` across content snapshot changes, older-snapshot rounds with unresolved comments stay in `rounds`, and only fully resolved older-snapshot rounds appear in `historyRounds`. `rangeKey` selects the snapshot directly without re-resolving the range. `POST /api/review/drafts` (with `range`, optional `rangeKey`, `anchor`, `body`, optional `category`/`severity`), `/api/review/drafts/update`, `/api/review/drafts/delete`, `/api/review/submit` (`range`, optional `rangeKey`, `summary`), and `/api/review/confirm` mutate the store. Creating a draft with a stale `rangeKey` is rejected; submitting resolves `range` to the latest content snapshot (using `rangeKey` only when `range` is omitted), collects active drafts for that range from earlier snapshots, and freezes that target snapshot's changes. Mutations require the session token (`x-testx-review-token`) and same-origin checks; on the default read-only server they are rejected with `405`, and `GET /api/review/state` reports `enabled: false` without a token.

## Embed in a repository (docsify-style)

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

The package is published as `@qtacore/testx`, and jsDelivr serves its files from npm. External repositories embedding the viewer should pin an explicit version in the CDN URLs; this repository's own `index.html` intentionally uses the `@0` semver range so its Pages site follows new 0.x releases automatically.

2. A generated index, committed to the repository:

```bash
testx testxify index          # write .testx/index.json
testx testxify index --check  # exit 1 when the file is stale (use it in CI)
testx testxify hook install   # keep the index up to date on every commit
```

Then enable GitHub Pages for the branch. This repository uses branch deployment: `main` at `/ (root)`, with the root `.nojekyll` file committed. Notes:

- **Data base**: the bundle reads `.testx/index.json` and the case files relative to the page directory, so `index.html` belongs at the repository root. Put the page elsewhere, or serve the cases from another path, with `<script src="..." data-base="../">`.
- **`.testx/` on GitHub Pages**: Jekyll skips dot-directories, so an empty `.nojekyll` file at the published root is required with branch-based deployment; otherwise `.testx/index.json` returns 404. Deploying with GitHub Actions instead would not run Jekyll.
- **No review diff or comments**: the browser has no Git access and no local server, so the Review and Issues tabs are hidden and review writes are disabled; browsing, filtering, and localization behave like the served UI.
- **Local preview**: run `pnpm build:web:cdn`, serve the repository root over HTTP (for example `python3 -m http.server 4175 --bind 127.0.0.1`), and open `index.local.html`. It is a copy of `index.html` that loads the locally built `dist/testxify/cdn/testxify.js` / `testxify.css` instead of jsDelivr, so it cannot be served from GitHub Pages (where `dist/` is not published).
- **Read-only**, and it needs HTTP: `file://` cannot fetch the index or the case files.
- **Deterministic index**: `.testx/index.json` carries no timestamp and no local directory name, so regenerating it changes the file only when the cases changed. The pre-commit hook regenerates and re-stages it whenever a commit touches a `*.testx.yaml` or `.testx.yaml` file.
- **Hook installation**: `testx init` installs this hook during repository setup, and `testx testxify hook install` can be run separately. It writes a marked block into the hooks directory git actually uses, inserting it before any `exec` line so it still runs, and `testx testxify hook uninstall` removes only that block. It refuses hooks paths shared with other repositories (`core.hooksPath` pointing outside the repository); set a repository-local path first, for example `git config core.hooksPath .githooks`.
- **CLI lookup in the hook**: the block runs `git config testx.cli` first (for example `git config testx.cli "node src/cli.ts"` in a checkout without an installed binary), then `node_modules/.bin/testx`, then `testx` on `PATH`.

The data source is selected by the `@testxify/source` alias in `vite.config.ts`: `src/testxify/web/source/api.ts` for the served UI and `src/testxify/web/source/embed.ts` for the embedded bundle. Both expose the same surface (`fetchIndex`, `fetchCaseText`, `fetchDiff`, `supportsDiff`, `supportsReview`, and the review functions); the embedded source reports `supportsReview = false` and rejects review reads and writes.
