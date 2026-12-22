# Using TestX

This guide walks an end user through adopting TestX in a repository: installing the CLI, writing cases, validating and formatting them, browsing and reviewing them, and wiring TestX into Git and CI. TestX stores test cases as YAML files in version control, so every change is a normal reviewable commit. Reference documentation for each subsystem lives alongside this guide in this directory.

## Requirements and installation

- Node.js `>= 24`
- A Git repository (recommended; required for diff, merge, and review features)

Run the published package without installing, or install the `testx` binary globally:

```bash
npx @qtacore/testx validate
npm install -g @qtacore/testx
testx validate
```

To run from a clone of this repository instead, see [development.md](development.md).

## 1. Set up a repository

From the repository root, run:

```bash
testx init --title="Project test cases"
```

`init` is idempotent and prepares:

- the root `.testx.yaml` (`schema: testx/dir@1`; an existing file is preserved)
- in a Git repository, `.gitattributes` with `*.testx.yaml merge=testx` and `.testx.yaml -merge`, the repository-local `merge.testx` driver config, and the `testxify` pre-commit hook that keeps `.testx/index.json` up to date
- `.testx/index.json` for the static viewer

Use `--no-hooks` to skip the pre-commit hook, `--no-git` to skip all Git setup, and `--format=json` for machine-readable results. Outside a Git repository, only the TestX files are written and Git setup is skipped. If `core.hooksPath` points outside the repository, `init` refuses to install the hook before writing files; set a repository-local path or rerun with `--no-hooks`. Running `init` in a directory below an existing TestX repository root is refused.

The directory containing the outermost `.testx.yaml` is the TestX repository root; every `.testx.yaml` is directory metadata, never a test case. Subdirectories can add their own `.testx.yaml` with `schema: testx/dir@1` to set directory metadata or declare/override allowed `meta` namespaces for cases in that subtree (see [metadata and namespaces](#metadata-and-namespaces)).

```yaml
# cases/auth/.testx.yaml
schema: testx/dir@1
title: Authentication
```

Commit the generated files with your first cases.

## 2. Create and edit a case

Generate a case skeleton with a fresh immutable UUID. Run `new case` from the repository root; `--dir` is the target directory and accepts one or more `--tag` flags.

```bash
testx new case \
  --title="Login succeeds with valid credentials" \
  --dir=cases/auth \
  --tag=auth \
  --tag=smoke \
  --priority=P0 \
  --owner=alice
```

This creates `cases/auth/login-succeeds-with-valid-credentials.testx.yaml`:

```yaml
schema: testx/case@1
id: 33044462-ba54-481e-af25-49a7c40d43ac
title: Login succeeds with valid credentials
status: draft
priority: P0
owner: alice
tags:
  - auth
  - smoke
steps:
  - action: TODO
    expect: TODO
```

Replace the placeholder `TODO` steps and fill in the case:

```yaml
schema: testx/case@1
id: 33044462-ba54-481e-af25-49a7c40d43ac
title: Login succeeds with valid credentials
status: active
priority: P0
owner: alice
tags:
  - auth
  - smoke
preconditions:
  - Account is registered and not locked
steps:
  - action: Open /login
    expect: Show username and password inputs
  - action: Enter valid credentials and submit
    expect: Redirect to /home and show the current username in the header
meta:
  requirement: PROJ-1234
```

Rules to know:

- Required fields: `schema`, `id`, `title`, `steps`. `status` is `draft | active | deprecated`, `priority` is `P0 | P1 | P2 | P3`.
- `id` is an immutable UUID: it identifies the case even if the file is renamed or moved. Generate it with `testx new case` rather than typing one.
- `steps` are ordered and order-sensitive; each step has `action` and `expect`. An `expect` assertion is what makes a case meaningful.
- `tags` are flat, lowercase, hyphenated labels (`[a-z0-9-]`) for classification and filtering.
- Use lower-case hyphenated file names ending in `.testx.yaml`, for example `login-success.testx.yaml`.
- Undefined top-level fields or step fields are rejected; put organization-specific data under `meta.<namespace>`.
- The YAML profile is strict: no anchors/aliases, explicit tags, duplicate keys, tabs, or multi-document files. Quote values that YAML would reinterpret, for example `'1.10'` (otherwise it is parsed as the number `1.1`).

Find full constraints with the built-in schemas:

```bash
testx schema case
testx schema dir
```

### Metadata and namespaces

Every `meta` namespace used in a case must be declared in that directory's `.testx.yaml` or an ancestor's. Each declaration carries an inline JSON Schema that validates `meta.<namespace>`:

```yaml
schema: testx/dir@1
title: Project test cases
meta:
  requirement:
    description: Requirement identifier from the issue tracker
    schema:
      type: string
      pattern: '^[A-Z]+-[0-9]+$'
```

With the declaration above, `meta: { requirement: PROJ-1234 }` is valid, while `meta: { requirement: 123 }` fails with `TX302` and an undeclared `meta.other` fails with `TX301`. A closer `.testx.yaml` overrides ancestor declarations for its own subtree. Full DSL reference: [dsl.md](dsl.md).

## 3. Validate and format

Run these before every commit:

```bash
testx validate                # profile, schema, semantic and repository checks
testx fmt                     # rewrite cases into canonical format
testx fmt --check             # report only; exit 1 if any file is not canonical
testx validate cases/auth     # restrict checks to a path
```

`validate` reports warnings as well as errors, with file, line/column, JSON Pointer, and a fix hint. `--format=json` emits a stable machine-readable structure.

`fmt` fixes field order, step field order, tag order, indentation, line breaks, and flow-to-block style. Comments are preserved, and the output is re-parsed and compared by value before writing; if the round trip does not match, the change is discarded (`TX901`). Canonical formatting means formatting-only edits never create noise in review or merge conflicts.

Exit codes: `0` success; `1` validation failed, formatting differences found, or merge conflicts; `2` usage or runtime error.

## 4. Inspect cases

```bash
testx show 991ed8ae-07fd-47f7-aaa0-5159454bae0b
testx show 991ed8ae-07fd-47f7-aaa0-5159454bae0b --brief
testx show 991ed8ae-07fd-47f7-aaa0-5159454bae0b --format=json
```

`show` resolves a case by its `id`, independent of the file path.

## 5. Browse and review in a browser

Start the local viewer:

```bash
testx testxify
testx testxify --port=4173
testx testxify --review       # enable local diff review comments and agent handoff
```

The UI listens on `127.0.0.1:4173` by default and offers:

- **Browse**: a case tree grouped by directory, filtering by status, priority, tag, and free text, and a detail view with steps, preconditions, tags, and metadata.
- **Review**: semantic diffs for uncommitted, staged, unstaged, and last-commit changes or a custom Git range (`base..head` / `base...head`). Changed fields, tags, preconditions, and steps are highlighted inline; format-only changes are shown separately. Directory nodes can be selected to see their changed cases and `.testx.yaml` metadata changes (title, description, `meta` schema, and other metadata fields), which appear as directory metadata entries under the matching directory. The view and range are stored in the URL (`?view=review&range=HEAD..INDEX`) so links are shareable.
- **Language**: English and Simplified Chinese (`zh-CN`), selectable from the header or `?lang=`.

By default the viewer is read-only: edit cases in your editor and commit them through Git. With `--review` (loopback hosts only), the Review view also accepts comments on changed cases, fields, tags, steps, directories, directory metadata fields, or the whole round. See [Review comments with an agent](#review-comments-with-an-agent). From a clone, `pnpm testxify` rebuilds the frontend and serves it. Full details: [testxify.md](testxify.md).

### Review comments with an agent

`testx testxify --review` enables a local human–agent review loop. Comments stay as editable drafts until you submit them as a round; submitted rounds are immutable, and agent replies never auto-resolve a comment.

1. In the Review view, select the diff range and a target (case, field, tag, step, step field, directory, directory metadata field, or whole round), write a draft comment, optionally set category/severity, and submit the round with an optional summary.
2. The agent claims the next submitted round, makes the case edits, validates and formats, and replies per comment:

```bash
testx review next --format=json
testx review next --wait --timeout=60 --agent=my-agent --format=json
testx review show <round-id>
testx review reply <comment-id> --outcome=addressed --summary="Restored the original title." \
  --file=cases/login.testx.yaml --case=<case-id> --agent=my-agent --format=json
testx review export --output=review-feedback.jsonl
```

3. Refresh happens automatically in the open Review view: replies, statuses, and file changes appear without a full reload. Confirm each comment as resolved or reopen it in the UI; the CLI cannot resolve comments. Comments carry an automatic anchor status (`valid`, `changed`, `relocated`, or `outdated`); `changed` is only a UI hint, and `outdated` comments stay actionable for resolve/reopen/export. Snapshots freeze diff context, not comment lifetime: drafts for the same review range stay in current drafts, and rounds with unresolved comments stay in current rounds until every comment is resolved; fully resolved older-snapshot rounds move to a separate outdated group (drafts from other ranges are listed separately).
4. Use `testx review list` to inspect rounds and `testx review export` to write schema-versioned JSONL feedback records (`testx/review-feedback@1`) for later analysis.

The review store lives in the repository's Git directory (`<git-dir>/testx/reviews/`), so it is never committed and does not appear in `git status`. `state.json` is a pointer-only index; range directories are keyed by content snapshot ids (`ranges/<baseSnapshot>..<headSnapshot>/`), where each side is `snap-v1-<sha256>` over the raw bytes of all `*.testx.yaml` case files and `.testx.yaml` metadata at that revision. Because both sides are content-addressed, `HEAD..WORKTREE` keeps the same key after `git add` or after committing, while changing any case or metadata byte produces a new snapshot range. Drafts live in `range.json` with their creation snapshot key but stay active for their review range across snapshot changes; frozen changed-case snapshots live once at range level under `changes/`, and each round has `round.json` with comments, anchor statuses, replies, and change references. Its record formats are defined by `schema/review-store@1.schema.json`, `schema/review-range@1.schema.json`, `schema/review-round@1.schema.json`, `schema/review-change@1.schema.json`, and `schema/review-feedback@1.schema.json`; inspect them with `testx schema <name>`. A `testx-review` skill is included at `skills/testx-review/SKILL.md` for agents. Full command details: [cli.md](cli.md) and [testxify.md](testxify.md).

### Work a review round with an agent

You can run a complete review loop between yourself and an AI agent: you review a diff in the browser, and an agent with the bundled `testx-review` skill edits the cases and reports back.

1. **Send the agent the prompt and the skill.** The repository ships `skills/testx-review/SKILL.md`; copy it into your agent's skills directory or reference the file path. The skill defines how to handle review rounds, so the prompt only needs the task and where to put the result, for example:

   ```text
   Follow skills/testx-review/SKILL.md. Design a test case for account lockout after repeated failed logins, save it under examples/auth/, then wait for and process the next TestX review round.
   ```

   Replace the topic and directory with your own. The agent writes the new case under `examples/` first, so it shows up in the Review diff for you to comment on.

2. **Review the diff and submit the round yourself.** Start the server with `testx testxify --review` and open `?view=review&range=HEAD..WORKTREE`. Comment on the changed targets in the Review view, then open the Issues tab, check the drafts, add a short summary such as `Clarify the login error states`, and submit the round. Nothing reaches the agent until you submit; drafts stay editable in the local store.

3. **The agent claims the round and does the work.** Following the skill, the agent claims the round, reads each comment and its anchor (`case`, `field`, `tag`, `step`, `dir`, or `round`), edits the matching files, runs `testx validate` and `testx fmt`, and replies to every comment with `addressed`, `needs-info`, or `declined`. It never edits the review store directly and cannot resolve comments.

4. **Confirm the result in the UI.** The open Review or Issues view updates automatically: replies, statuses, and refreshed diffs appear without a reload. Check the agent's replies and changes, then mark each comment `resolved`, or `reopen` it with follow-up feedback; a reopened round becomes claimable again by `testx review next`. If another agent or operator holds the store lock, the agent sees `TX406` and should wait and retry instead of forcing it. Use `testx review list` to inspect rounds and `testx review export --output=review-feedback.jsonl` to archive the feedback.

### Publish a static viewer

A repository can also publish a serverless, read-only viewer on GitHub Pages or any static HTTP host. The embedded bundle has no Git access, so the Review tab is hidden.

1. Add a root `index.html` that loads the CDN bundle (pin an explicit version for repositories outside this one):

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

2. Generate the index committed to the repository, and keep it fresh with the pre-commit hook (`testx init` already performs both during initial setup):

```bash
testx testxify index          # write .testx/index.json
testx testxify index --check  # exit 1 when stale (use in CI)
testx testxify hook install   # update and re-stage the index on commits
```

3. For branch-based GitHub Pages, commit an empty `.nojekyll` file at the published root so `.testx/index.json` is served instead of being skipped by Jekyll. Then enable Pages for the branch.

Notes:

- The page must be served over HTTP, not `file://`, and the bundle resolves cases relative to the page directory; place `index.html` at the repository root or set `data-base` on the script tag.
- `.testx/index.json` is deterministic (no timestamp or local path), so it changes only when cases change.
- `testx testxify hook uninstall` removes only the block installed by `hook install`. Hooks paths outside the repository are refused; for a shared `core.hooksPath`, set a repository-local path first (for example `git config core.hooksPath .githooks`).
- The hook finds the CLI through `git config testx.cli`, then `node_modules/.bin/testx`, then `testx` on `PATH`. In a source checkout you can set `git config testx.cli "node src/cli.ts"`.

## 6. Work with Git

### Semantic diff

`testx diff` compares cases by meaning rather than text:

```bash
testx diff HEAD..WORKTREE          # all uncommitted changes
testx diff HEAD..INDEX             # staged changes
testx diff INDEX..WORKTREE         # unstaged changes
testx diff main...feature/login    # merge-base range (three dots)
testx diff HEAD~1..HEAD --format=json
```

It reports added, removed, modified, and format-only cases, with field changes, tag additions/removals, step changes (`added` / `removed` / `modified` / `reordered`), and moved cases by id. `...` is not valid with the `INDEX` and `WORKTREE` pseudo-revisions.

### Field-level merge driver

`testx init` already writes the `.gitattributes` entries (`*.testx.yaml merge=testx` and `.testx.yaml -merge`) and the repository-local `merge.testx` config. For an existing TestX repository, enable the driver once per clone:

```bash
git config merge.testx.name "TestX field-level merge"
git config merge.testx.driver "testx merge-driver %O %A %B"
```

Clean merges are formatted canonically and pass validation. Both sides changing the same field differently, conflicting insertions, or deletion versus edit at the same step position are reported as conflicts with case id, path, step index, and field; the file is marked conflicted so you can resolve it manually. See [diff-merge.md](diff-merge.md).

### Suggested CI checks

```bash
testx validate
testx fmt --check
testx testxify index --check
```

### Using TestX from AI agents

Every command supports `--format=json` for stable structured output, and diagnostics carry stable `TX###` error codes plus a fix hint. Agents can call `testx schema case` / `testx schema dir` to read the source-of-truth constraints, `testx new case` to mint ids, `testx validate --format=json` to self-check edits, and `testx review next` / `testx review reply` to process human review rounds. For review work, point the agent at `skills/testx-review/SKILL.md`; see [Work a review round with an agent](#work-a-review-round-with-an-agent) for the full loop. Error codes are never renamed or reused. See [cli.md](cli.md) for the full command and error-code reference.

## 7. Common errors

| Code  | Meaning                                                       | Typical fix                                                  |
| ----- | ------------------------------------------------------------- | ------------------------------------------------------------ |
| TX002 | YAML syntax error                                             | Fix indentation or quoting; avoid tabs                       |
| TX004 | Anchor or alias used                                          | Inline the value; the strict YAML profile forbids it         |
| TX006 | Duplicate key                                                 | Remove the repeated field                                    |
| TX101 | Missing required field                                        | Add `schema`, `id`, `title`, or `steps`                      |
| TX102 | Undefined field                                               | Move extension data under `meta.<namespace>`                 |
| TX202 | Duplicate case id within the repository                       | Give each case its own `id`                                  |
| TX203 | Case has no assertions (warning)                              | Add `expect` to steps                                        |
| TX205 | File name violates naming convention (warning)                | Use lowercase hyphenated `*.testx.yaml` names                |
| TX301 | `meta` namespace not declared in any applicable `.testx.yaml` | Declare it in the directory or an ancestor `.testx.yaml`     |
| TX302 | `meta` value does not match its namespace schema              | Adjust the value to the declared inline JSON Schema          |
| TX401 | Review store unreadable or corrupt                            | Inspect `<git-dir>/testx/reviews/state.json` and range files |
| TX402 | Review requires a Git repository                              | Run the command inside a Git repository                      |
| TX403 | Review round not found                                        | Check the round id with `testx review list`                  |
| TX404 | Review comment or draft not found                             | Refresh the review state and retry with a current id         |
| TX405 | Invalid review operation or state                             | Check the comment/round status before retrying               |
| TX406 | Review claim conflict or store busy                           | Wait for the other agent or retry later; do not force it     |
| TX407 | Review range or diff unavailable                              | Check the diff range and Git revisions                       |
| TX902 | File is not canonically formatted (`fmt --check`)             | Run `testx fmt`                                              |

## Where to go next

- Sample cases covering auth, API, checkout, search, Chinese titles, and minimal cases: [examples/](../examples/)
- DSL and `.testx.yaml` reference: [dsl.md](dsl.md)
- Commands, exit codes, and all `TX###` codes: [cli.md](cli.md)
- Semantic diff and merge details: [diff-merge.md](diff-merge.md)
- Viewer, localization, and static embedding: [testxify.md](testxify.md)
- Contributing, toolchain, CI, and release process: [development.md](development.md)
