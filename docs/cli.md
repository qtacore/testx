# CLI Reference

Install or run the CLI:

```bash
npx @qtacore/testx <command>               # run the published package without installing
npm install -g @qtacore/testx              # install globally (the binary is named testx)
```

From a clone, run `node src/cli.ts <command>` (or `pnpm testx <command>`), or `node dist/cli.js <command>` after `pnpm build`.

## Commands

```bash
testx init [path] [--title=<title>] [--no-git] [--no-hooks] [--format=json]
testx validate [path...] [--format=json]   # profile / schema / semantic / repository checks
testx fmt [path...] [--check]              # canonical formatting; --check only reports
testx show <case id> [--brief] [--format=json]
testx new case --title=<title> [--dir=examples/auth] [--id=<uuid>] [--tag=auth] [--priority=P1]
testx diff <base>..<head> [--format=json]  # semantic diff between two Git revisions (INDEX / WORKTREE supported)
testx merge-driver <base> <ours> <theirs>  # Git merge driver entry point
testx schema [case|dir|review-store|review-range|review-round|review-change|review-feedback]  # print JSON Schema
testx testxify [path] [--host=...] [--port=...] [--review]  # viewer and diff review UI; --review enables local comments
testx testxify index [path] [--check] [--format=json]  # write .testx/index.json for the embedded frontend
testx testxify hook install|uninstall [path]      # pre-commit hook that keeps .testx/index.json up to date
testx review next [--wait] [--timeout=<seconds>] [--agent=<name>] [--format=json]  # claim the next submitted review round
testx review list [--format=json]                  # list review rounds and statuses
testx review show <round-id> [--format=json]       # show a round with comments, replies, and statuses
testx review reply <comment-id> --outcome=<addressed|needs-info|declined> --summary=<text> [--file=<path>]... [--case=<id>]... [--agent=<name>] [--format=json]
testx review export [--output=<file>] [--format=json]  # export JSONL feedback records
```

Exit codes: `0` success; `1` validation failed, `--check` found differences, or a merge driver reported conflicts; `2` usage or runtime error.

## What `init` does

`testx init [path]` prepares a repository for TestX and is safe to run again:

1. Creates the root `.testx.yaml` (`schema: testx/dir@1`, optional `--title=<title>`) when missing; an existing file is kept unchanged. If the target directory or an ancestor already has a `.testx.yaml`, `init` refuses rather than creating a nested repository root.
2. Inside a Git repository, ensures `.gitattributes` registers `*.testx.yaml merge=testx` and `.testx.yaml -merge`, sets the repository-local `merge.testx.name` and `merge.testx.driver` config, and installs the same pre-commit index hook as `testx testxify hook install`.
3. Writes `.testx/index.json` for the static viewer.

The merge driver command resolves the CLI from `git config testx.cli` first, then an executable `node_modules/.bin/testx`, then `testx` on `PATH` (a warning is reported when the last fallback is not found on `PATH`). `--no-git` skips `.gitattributes`, Git config, and the hook; `--no-hooks` skips only the hook. Outside a Git repository, Git setup is skipped automatically. The JSON output reports the action taken for each item (`created`, `updated`, `unchanged`, or `skipped`); a refused shared `core.hooksPath` exits with code `2` before writing files.

## What `fmt` does

Fixes field order, fixes step field order, sorts tags, normalizes flow style to block style, unifies indentation and line breaks, and disables auto line wrapping. The goal is that changes without semantic differences produce no diff. Comments are preserved; before writing back, the output is re-parsed and compared value-by-value with the original data, and the change is discarded on mismatch.

## What `testx review` does

The review command family is the agent and operator interface for the local diff review store. Comments are created in the `testxify` Review view (`testx testxify --review`), not through the CLI.

- `next` claims the next `submitted` round and marks it `claimed` with a lease; `--wait` watches the whole review store directory with recursive `fs.watch` (plus a fallback non-recursive watch and a slow fallback poll) until a round appears, bounded by `--timeout=<seconds>` (default 60). With no pending round, JSON output reports `round: null`. Drafts are never returned until submitted.
- Comment anchors target a changed case (`case`, `field`, `tag`, `step`), a directory (`dir`, with a `dir` path, `file` pointing at its `.testx.yaml`, an optional metadata `field`, and the frozen quote), or the whole `round`.
- `list` and `show <round-id>` inspect rounds, comments, replies, and statuses without changing state.
- `reply <comment-id> --outcome=... --summary=...` appends a structured agent reply, optionally with repeated `--file=<path>` and `--case=<id>` flags, and advances the round to `replied` once every comment has a reply. Outcomes are `addressed`, `needs-info`, and `declined`.
- `export` prints schema-versioned JSONL feedback records (`testx/review-feedback@1`), one per comment with its `rangeKey`, content snapshot ids, resolved revision ids, anchor and `anchorStatus`, replies, status, and frozen before/after case snapshots; `--output=<file>` writes the same JSONL to a file.
- The CLI cannot resolve or reopen comments; only human confirmation in the `testxify` UI transitions a comment to `resolved` or `reopened`.
- Record schemas are the source of truth: `schema/review-store@1.schema.json` (pointer-only `state.json` index), `schema/review-range@1.schema.json` (`range.json` snapshot metadata and drafts), `schema/review-round@1.schema.json` (`round.json` with comments, anchors, anchor statuses, replies, claims, and change refs), `schema/review-change@1.schema.json` (one range-level change snapshot file), and `schema/review-feedback@1.schema.json` (one exported JSONL record). Print them with `testx schema review-store`, `testx schema review-range`, `testx schema review-round`, `testx schema review-change`, and `testx schema review-feedback`. Store reads/writes and exported feedback records are validated against these schemas; a mismatch fails with `TX401`.
- The store lives inside the repository's Git directory (`<git-dir>/testx/reviews/`) and is never committed. `state.json` holds only pointers; data lives in `ranges/<baseSnapshot>..<headSnapshot>/range.json` (metadata and drafts), `ranges/<baseSnapshot>..<headSnapshot>/changes/<file>.json` (frozen range-level change snapshots), and `ranges/<baseSnapshot>..<headSnapshot>/rounds/<round-id>/round.json` (round, comments, and change refs). Range directory keys use content-addressed snapshot ids (`snap-v1-<sha256>` over the raw bytes of all `*.testx.yaml` case files and `.testx.yaml` metadata on each side), not mutable ref names or the `index` / `worktree` source token; the original range string and resolved revision ids are kept for display and traceability. All commands accept `--root=<dir>` and `--format=json`; store or state errors exit with code `1` and usage errors with code `2`.

## Error codes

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
| TX401 | Review store unreadable or corrupt                          |
| TX402 | Review requires a Git repository                            |
| TX403 | Review round not found                                      |
| TX404 | Review comment or draft not found                           |
| TX405 | Invalid review operation or state                           |
| TX406 | Review claim conflict or store busy                         |
| TX407 | Review range or diff unavailable                            |
| TX901 | Format round-trip check failed (change discarded)           |
| TX902 | File is not canonically formatted (`fmt --check`)           |

Schema detail: TX101 missing required field, TX102 undefined field, TX103 type mismatch, TX104 enum violation, TX105 constant mismatch, TX106 pattern mismatch, TX107 count/length constraint violated, TX108 invalid `meta` key name, TX100 other.

Diagnostics include file, line/column, JSON Pointer path, and a fix hint. `--format=json` emits a stable structure for agent consumption.
