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
testx schema [case|dir]                    # print JSON Schema
testx testxify [path] [--host=...] [--port=...]  # serve the read-only viewer and diff review UI
testx testxify index [path] [--check] [--format=json]  # write .testx/index.json for the embedded frontend
testx testxify hook install|uninstall [path]      # pre-commit hook that keeps .testx/index.json up to date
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
| TX901 | Format round-trip check failed (change discarded)           |
| TX902 | File is not canonically formatted (`fmt --check`)           |

Schema detail: TX101 missing required field, TX102 undefined field, TX103 type mismatch, TX104 enum violation, TX105 constant mismatch, TX106 pattern mismatch, TX107 count/length constraint violated, TX108 invalid `meta` key name, TX100 other.

Diagnostics include file, line/column, JSON Pointer path, and a fix hint. `--format=json` emits a stable structure for agent consumption.
