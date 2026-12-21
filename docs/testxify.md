# Visualization and Review (`testxify`)

`testx testxify [path] [--host=127.0.0.1] [--port=4173]` (or `pnpm testxify [path] --port=4173` from a clone, which rebuilds the browser UI first) starts a local read-only web UI. The browser frontend is a React 19 + TypeScript app under `src/testxify/web/` bundled with Vite into `dist/testxify/web/`; the server serves those built assets, raw case files, and a small API over the repository:

- **Browse**: case tree grouped by directory, lazy-loaded case parsing per directory, case detail rendering (steps, preconditions, tags, metadata), and filtering by status, priority, tag, and free text. The browser parses `.testx.yaml` files with the bundled `yaml` browser build.
- **Review diff**: pick a quick preset from the range dropdown (uncommitted, staged, unstaged, last commit) or enter a custom Git range (`base..head` or `base...head`) to browse changed cases in a changed-case tree grouped by directory and status (added, modified, removed, format-only). `INDEX` compares the staging area and `WORKTREE` the working tree (`HEAD..INDEX`, `HEAD..WORKTREE`, `INDEX..WORKTREE`). Selecting a case renders it in the case view with inline highlights for changed fields, tags, preconditions, and steps; the diff API includes parsed base/head case data for this rendering. The active view and diff range are reflected in the URL (`?view=review&range=HEAD..INDEX`), so links are shareable and browser back/forward navigates between views and ranges.
- **Performance**: only directory metadata and case paths are listed up front; case contents load per directory on demand.
- **Read-only**: writing edits back (`serve --write`) is intentionally not implemented yet; cases stay edited through Git and `testx fmt`.
- **Localization**: the UI supports English and Simplified Chinese (`zh-CN`), picked from `?lang=`, the `testxify.locale` localStorage key, or the browser language, and switchable from the page header. Case data and DSL enum values stay untranslated.

The server binds to `127.0.0.1` by default. `--port=0` picks a free port and `--format=json` prints the startup summary as JSON.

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
- **No review diff**: the browser has no Git access, so the Review tab is hidden; browsing, filtering, and localization behave like the served UI.
- **Local preview**: run `pnpm build:web:cdn`, serve the repository root over HTTP (for example `python3 -m http.server 4175 --bind 127.0.0.1`), and open `index.local.html`. It is a copy of `index.html` that loads the locally built `dist/testxify/cdn/testxify.js` / `testxify.css` instead of jsDelivr, so it cannot be served from GitHub Pages (where `dist/` is not published).
- **Read-only**, and it needs HTTP: `file://` cannot fetch the index or the case files.
- **Deterministic index**: `.testx/index.json` carries no timestamp and no local directory name, so regenerating it changes the file only when the cases changed. The pre-commit hook regenerates and re-stages it whenever a commit touches a `*.testx.yaml` or `.testx.yaml` file.
- **Hook installation**: `testx init` installs this hook during repository setup, and `testx testxify hook install` can be run separately. It writes a marked block into the hooks directory git actually uses, inserting it before any `exec` line so it still runs, and `testx testxify hook uninstall` removes only that block. It refuses hooks paths shared with other repositories (`core.hooksPath` pointing outside the repository); set a repository-local path first, for example `git config core.hooksPath .githooks`.
- **CLI lookup in the hook**: the block runs `git config testx.cli` first (for example `git config testx.cli "node src/cli.ts"` in a checkout without an installed binary), then `node_modules/.bin/testx`, then `testx` on `PATH`.

The data source is selected by the `@testxify/source` alias in `vite.config.ts`: `src/testxify/web/source/api.ts` for the served UI and `src/testxify/web/source/embed.ts` for the embedded bundle. Both expose the same `fetchIndex` / `fetchCaseText` / `fetchDiff` / `supportsDiff` surface.
