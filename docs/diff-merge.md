# Semantic Diff and Merge

## Semantic diff

`testx diff <base>..<head>` reads case files at both Git revisions and emits a semantic diff; `--format=json` returns a stable structure with `added`, `removed`, `modified`, and `formatOnly` arrays plus a `summary`. Modified entries report field changes, tag additions/removals, step changes (`added` / `removed` / `modified` / `reordered`), and `fromFile` when a case id moved to a different path. `base...head` resolves `base` to the merge-base commit.

Two reserved pseudo revisions compare uncommitted work: `INDEX` reads the staging area (for example `HEAD..INDEX` shows staged changes) and `WORKTREE` reads case files from the working tree, including untracked non-ignored `.testx.yaml` files (for example `HEAD..WORKTREE` shows all uncommitted changes and `INDEX..WORKTREE` shows unstaged changes). `...` is not supported with `INDEX` or `WORKTREE`. Formatting-only differences are listed separately and never reported as semantic changes.

## Three-way merge driver

`testx merge-driver %O %A %B` implements a three-way field-level merge for Git:

- Top-level fields and step fields merge per key; both sides changing the same field differently is a conflict.
- `tags` merge as a three-way set.
- `steps` merge by position; edits to different steps or different fields of the same step merge cleanly, while conflicting edits, conflicting insertions, or deletion-versus-edits at the same position are conflicts.
- Formatting-only differences never conflict, and clean output is canonically formatted.
- On conflict, non-conflicting changes are merged, conflicting fields keep ours, conflicts are reported with case id, path, step index, and field (JSON with `--format=json`), and the driver exits 1 so Git marks the file conflicted.

Clean merges pass `validate` and `fmt --check`. `testx init` configures the attributes and the local driver command. For an existing repository, register the driver once per clone (the repository already ships `.gitattributes` with `*.testx.yaml merge=testx` and `.testx.yaml -merge`):

```bash
git config merge.testx.name "TestX field-level merge"
git config merge.testx.driver "testx merge-driver %O %A %B"
```
