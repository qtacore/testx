# TestX Plan

Last updated: 2026-12-21

## Purpose

This document is the working plan for TestX: the problem we are solving, the design
decisions already made, the current state, and the staged roadmap. `README.md` and `docs/` are the
user-facing reference for the DSL and CLI; this document covers direction, scope
boundaries, and sequencing.

## Problem and positioning

AI coding agents can now read and write code reliably, but test cases still live in
Jira / Xray / TestRail / spreadsheets. Agents cannot reach them, reviewers cannot see
them next to code changes, and they do not evolve with the repository.

TestX puts test cases and test plans into the repository as structured files
("test cases as code"):

- **Decentralized**: files in Git or any file store, no server or database required.
- **Agent-friendly**: machine-validatable, stable error codes, JSON output, fix hints;
  an agent can write, validate, and iterate without human help.
- **Reviewable**: canonical formatting and semantic diff make every change to test
  coverage visible in code review.
- **Collaborative**: `testxify` is the shared review surface between humans and coding
  agents. Humans leave comments on semantic diffs, submit them as a batch, and confirm or
  reopen resolutions; agents read the submitted rounds through `testx review`, edit the
  cases, and reply per comment. Git remains the source of truth, and the review record is
  kept locally for later agent-improvement analysis.

The storage problem is solved by files in Git, but the day-to-day loop is still
split: a coding agent edits the repository while the human reads the result in an
editor, a tracker, or a chat window. TestX closes that loop in one local interface:
diff review becomes the place to comment and steer, and the review comments become
structured input for the agent.

## Design principles

1. **Test cases as code.** Git is the version system, review system, and permission
   system. TestX does not rebuild them.
2. **Everything explicit.** No YAML magic (anchors, aliases, explicit tags, duplicate
   keys, multi-document files). Predictable files make merging and diffing predictable.
3. **One case per file.** The most effective way to reduce merge conflicts is file
   granularity, not a smarter merge algorithm.
4. **Identity is explicit and immutable.** An `id` identifies a case; its path is only
   its storage location. Moving or renaming a file never breaks references.
5. **Schemas as single sources of truth.** `schema/case@1.schema.json` and
   `schema/dir@1.schema.json` drive validation, the future viewer, and agent
   documentation. No second copy of the rules.
6. **Canonical output.** Changes without semantic differences must produce no diff.
7. **Agent-first CLI.** Every command supports `--format=json`; error codes are a stable
   contract; diagnostics carry location and a fix hint.
8. **No execution engine.** TestX manages definition, review, merge, and traceability.
   Execution stays with existing runners.
9. **Human in the loop, agent at the keyboard.** Agents produce and revise test changes;
   humans steer and review them in `testxify` by commenting on semantic diffs and
   confirming resolutions. Review discussion is local state outside Git; the resulting
   case edits are ordinary working-tree changes that still pass validation, formatting,
   and Git review.

## Decisions (locked for v0)

| Area              | Decision                                                                                                                                                                                                                                                                                                                                                                            | Rationale                                                                                                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DSL carrier       | YAML 1.2 strict subset ("TestX YAML Profile") + JSON Schema 2020-12 validated with ajv                                                                                                                                                                                                                                                                                              | YAML is readable and has strong agent priors; the profile removes implicit behavior that breaks merges. Custom syntax, pure JSON, TOML, and host-language DSLs were rejected |
| Identity          | Explicit immutable `id`, a UUID generated by `crypto.randomUUID()`                                                                                                                                                                                                                                                                                                                  | Stable across moves and renames; no content hashes (they change identity on every edit)                                                                                      |
| Extensibility     | `schema` version header (`testx/case@1`) + `meta.<namespace>` extension area declared with inline JSON Schema in `.testx.yaml`; undefined fields and undeclared namespaces are rejected                                                                                                                                                                                             | Prevents wild fields from agent hallucinations; keeps organization extensions in one place                                                                                   |
| Steps             | Ordered list; each step has `action`, optional `expect`, and optional `note`; steps have no id                                                                                                                                                                                                                                                                                      | Order is semantically meaningful; keeps step YAML concise and avoids maintaining synthetic step keys                                                                         |
| Tags              | Unordered set; sorted by `fmt`                                                                                                                                                                                                                                                                                                                                                      | Set semantics eliminate order-only diff noise                                                                                                                                |
| Canonical format  | Fixed field order (case and step), sorted tags, block style, `lineWidth: 0`, preserves comments, round-trip verified before writing                                                                                                                                                                                                                                                 | Any non-semantic rewrite becomes a diff; formatting can never corrupt data                                                                                                   |
| Scope boundary    | Definition, validation, review, merge, traceability only; no runner or scheduler                                                                                                                                                                                                                                                                                                    | Prevents the project from growing into a platform; results must never be written back into case files                                                                        |
| Primary users     | Engineers and QA working in Git, plus coding agents driving edits; `testxify` is the review and diff-comment surface, not the primary editor                                                                                                                                                                                                                                        | Keeps content authoring in agents and Git, and bounds `testxify` to reviewing, commenting, and confirming resolutions rather than multiplayer editing or an online database  |
| Runtime           | TypeScript, Node.js >= 24 (verified on 24 and 26), pnpm 10, TypeScript 7, React 19 + Vite for the testxify frontend                                                                                                                                                                                                                                                                 | Core is written once and shared by the CLI and the future `testxify`                                                                                                         |
| testxify delivery | Default read-only command `testx testxify [path]` in the same CLI; React 19 + TypeScript browser frontend bundled with Vite into `dist/testxify/web/`; browser-side YAML parsing; review comments only through the opt-in review mode (Stage 4)                                                                                                                                     | One TypeScript toolchain and no separate frontend package; default and embedded modes stay read-only, and comment writes require an explicit local review session            |
| Review surface    | First version supports comments only in the `testxify` diff review (changed cases, fields, tags, steps, and round-level remarks); browse-mode comments are deferred                                                                                                                                                                                                                 | Diff review is where the agent's work and the human's decision already meet; keeps the first version small                                                                   |
| Review command    | An independent `testx review` subcommand family (`--format=json`, stable error codes) is the agent and operator interface; no `testx collab` command or server bridge                                                                                                                                                                                                               | Agents already live on the CLI; the local store is the shared contract, so no extra server protocol surface is needed                                                        |
| Review writes     | Opt-in review mode only, loopback-only and token-protected; restricted to local review-store writes (draft comments, round submission, replies, human confirmation/reopen); no case-file editor endpoints, no commits, no command execution                                                                                                                                         | Explicit write design that keeps case content in agents/Git and keeps default `testxify` and embedded mode read-only                                                         |
| Review store      | Local, Git-excluded plain-file store inside the repository's Git directory (for example `.git/testx/reviews/`); pointer-only `state.json`, range directories keyed by content snapshot pairs (`snap-v1-<sha256>` over raw case and metadata bytes), frozen change snapshots stored once at range level, never committed and no database; schema-versioned JSONL export for analysis | Does not pollute Git or static embedding; durable case history stays in Git commits, while the review log can feed later agent improvement                                   |
| Review rounds     | Comments are editable drafts until submitted; submission freezes an immutable round; agent replies never auto-resolve; a human must confirm resolution (batch confirmation deferred)                                                                                                                                                                                                | Mirrors GitHub-style batch review handoff and keeps accepted/rejected outcomes trustworthy as improvement signal                                                             |
| Review anchors    | Diff-mode anchors use semantic targets (case id, field, tag, step index/field, side) plus diff range, base/head snapshots and revisions, and a required quoted context; flow status (`submitted`/`replied`/`resolved`/`reopened`) is separate from automatic anchor status (`valid`/`changed`/`relocated`/`outdated`), which never auto-resolves comments                           | Stable across edits and relocations; avoids raw line-number drift and makes missing or changed context visible without silently attaching comments to the wrong target       |
| Feedback signal   | Each round records comments, anchors, optional comment category/severity, agent replies, changed files / before-after case versions, validation status, and human resolved/reopened outcomes; exportable JSONL                                                                                                                                                                      | Captures every review comment and its corresponding issue and outcome as future agent-improvement evidence without writing results into case files                           |
| CLI contract      | Exit codes 0 (ok) / 1 (validation or check failed) / 2 (usage or runtime error); `--format=json` on every command                                                                                                                                                                                                                                                                   | Scripts and agents need stable, unambiguous signals                                                                                                                          |
| Error codes       | Stable contract: only add codes, never rename or reuse retired ones (see `docs/cli.md`)                                                                                                                                                                                                                                                                                             | Agents branch on codes, not on message text                                                                                                                                  |

## Architecture (as built in v0)

`src/` is organized by layer; unit tests are colocated as `*.test.ts`. Dependencies point inward: `cli.ts -> commands -> core / repo / diff`; `core` has no filesystem, repository, or CLI dependencies.

| Module                | Responsibility                                                                                                                                             |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cli.ts`              | Thin entry point: help/version, command dispatch, exit codes                                                                                               |
| `commands/*.ts`       | One module per CLI command (`validate`, `fmt`, `show`, `new-case`, `diff`, `merge-driver`, `schema`, `testxify`, `review`) plus shared output/exit helpers |
| `testxify/server.ts`  | Local HTTP server: Vite-built UI assets, repo index, raw case file, semantic diff API, and opt-in loopback review mutation routes                          |
| `testxify/index.ts`   | Builds the directory/case tree by scanning the repository                                                                                                  |
| `testxify/review.ts`  | Local Git-excluded review store: drafts, immutable rounds, semantic anchors, replies, human confirmation, feedback export                                  |
| `testxify/web/`       | React 19 + TypeScript browser UI (case tree, filters, case detail, diff review, review comments) bundled with Vite into `dist/testxify/web/`               |
| `vite.config.ts`      | Vite build configuration for `src/testxify/web/`                                                                                                           |
| `core/profile.ts`     | TestX YAML Profile parser (strict subset, returns diagnostics with positions)                                                                              |
| `core/schema.ts`      | Loads the JSON Schema, compiles it with ajv, maps violations to stable codes and hints                                                                     |
| `core/locate.ts`      | Maps JSON Pointers back to YAML AST positions for line/column reporting                                                                                    |
| `core/validate.ts`    | Validation rules pipeline: profile -> schema -> semantic -> repository-level checks                                                                        |
| `core/format.ts`      | Canonical formatter with round-trip safety check                                                                                                           |
| `core/ids.ts`         | Case id generation and validation; title slugging                                                                                                          |
| `core/diagnostics.ts` | Diagnostic model, error codes, sorting and text rendering                                                                                                  |
| `core/constants.ts`   | Shared file names, suffixes, and namespace patterns                                                                                                        |
| `repo/repo.ts`        | Repository root discovery (outermost `.testx.yaml`), metadata/case file enumeration                                                                        |
| `repo/load.ts`        | Loads case files and metadata scopes from the repository                                                                                                   |
| `repo/git.ts`         | Git revision adapter: lists and reads case files at Git revisions                                                                                          |
| `diff/diff.ts`        | Semantic diff between case versions (fields, tags, steps, format-only classification)                                                                      |
| `diff/merge.ts`       | Three-way field-level merge with structured conflicts and canonical output                                                                                 |

Validation layers are strict: a file that fails the profile layer is not passed to later
layers, and each layer owns a disjoint set of error codes (TX0xx profile/config, TX1xx
schema, TX2xx semantics, TX9xx formatting).

Delivered in Stage 4 (v1): `testxify/review.ts` owns the local review store
(drafts, immutable rounds, semantic anchors with automatic anchor status, replies, human
confirmation, JSONL export) at `<git-dir>/testx/reviews/`, with a pointer-only
`state.json`, range directories `ranges/<baseSnapshot>..<headSnapshot>/` keyed by
content snapshot ids (raw case + metadata bytes on each side), and range-level
frozen change snapshots;
`commands/review.ts` implements the independent `testx review` command family
(`next`, `show`, `list`, `reply`, `export`); `testxify/server.ts` serves opt-in
review-mode routes (`/api/review/state`, `drafts`, `drafts/update`, `drafts/delete`,
`submit`, `confirm`) with a session token and same-origin checks on loopback hosts;
the diff review components in `src/testxify/web/` render comment threads, draft
editing, round submission, and confirm/reopen controls and refresh from the store.
Default `testxify` and the embedded bundle keep the same read-only `api.ts` /
`embed.ts` surface (`supportsReview` is `false` in the embed source). The
`testx-review` skill ships at `skills/testx-review/SKILL.md`.

## Current status

### Stage 1 — DSL v0 and CLI foundation (done)

- `schema/case@1.schema.json` — case format, single source of truth.
- `testx validate` — profile, schema, semantic, and repository-level checks; diagnostics
  include file, line/column, JSON Pointer path, and a fix hint.
- `testx fmt` — canonical formatter; `--check` for CI; idempotent; round-trip verified.
- `testx show` — lookup by id (`--brief`, `--format=json`).
- `testx new case` — skeleton with a fresh unique id; `status: draft` with placeholders
  that validate reports as warnings (TX206).
- `testx schema` — prints the JSON Schema for agents and tooling.
- Unified `.testx.yaml` directory metadata/config validated by `schema/dir@1.schema.json` (`title`, `description`, optional inline `meta` namespace schemas); every `.testx.yaml` marks a case directory and the outermost one marks the repository root; undeclared `meta` namespaces fail validation (TX301), namespace schema violations fail with TX302, and invalid metadata/config fails with TX011. Root declarations apply globally; closer `.testx.yaml` files override for their subtree.
- 61 tests at Stage 1 completion; verified on Node 24 and Node 26.

### Stage 2 — Structured merge and semantic diff (done)

- `testx diff <base>..<head>` — semantic diff between two Git revisions (plus
  `base...head` merge-base support): cases added/removed/modified, field changes,
  tag changes, steps added/removed/modified/reordered, and `formatOnly` classified
  separately; cross-file moves are reported via `fromFile` keyed by case `id`.
- `testx merge-driver <base> <ours> <theirs>` registered via `.gitattributes` as
  `*.testx.yaml merge=testx` (`.testx.yaml` metadata excluded): three-way
  field-level merge. Tags merge as a three-way set; steps merge by position with
  field-level merging inside a step; conflicting edits/insertions/deletions report
  case id, path, step index, and field and exit 1. Format-only differences never
  conflict. Clean output is canonically formatted and passes validation.
- Conflict representation decision: non-conflicting changes are merged, conflicting
  fields keep ours, structured conflicts are printed to stderr (JSON with
  `--format=json`), and the driver exits 1 so Git marks the file conflicted.
- 88 tests; verified on Node 24 and Node 26.

## Roadmap

Order matters: `testxify` consumes the Stage 2 semantic diff and is delivered; the human–agent diff review loop comes next, then test plans and reference integrity.

### Stage 3 — `testxify` (done)

**Goal:** local visualization and review, similar in deployment to docsify.

Scope:

- Read-only mode: React 19 + TypeScript browser frontend bundled with Vite plus browser-side DSL parsing; case tree, filtering by
  tag/priority/status, and case detail rendering.
- Semantic diff review view that consumes the Stage 2 diff: what coverage changed,
  which steps changed, what is purely formatting.
- Performance: lazy loading by directory; only directory metadata and case paths are listed up front.
- The optional `testxify serve --write` sketch was folded into the opt-in review mode of Stage 4 (comments only; case files stay edited by agents and Git).

Delivered (read-only):

- `testx testxify [path]` serves a browser UI at `http://127.0.0.1:4173/` by default; the frontend is a React 19 + TypeScript app under `src/testxify/web/`, bundled with Vite into `dist/testxify/web/`, and parses case YAML with the bundled `yaml` browser build.
- Case tree loads per directory on demand, with filters for status, priority, tag, and free text, plus full case detail rendering (steps, preconditions, tags, metadata).
- Review diff view fetches `/api/diff` from the Stage 2 semantic diff and explicitly separates coverage additions/removals, field/tag/step changes, and formatting-only changes.
- The optional write mode originally sketched as `testx testxify serve --write` is now designed as Stage 4's opt-in review mode (review comments only); default `testxify` and the embedded bundle remain read-only.

Acceptance criteria:

- `pnpm testxify` builds the web UI and serves a directory, rendering cases and a review view of a diff.
- Review output makes coverage additions/removals explicit.

### Stage 4 — Human–agent review loop in `testxify` (v1 done)

**Goal:** `testxify` diff review becomes the shared surface where a human and a coding
agent work on test cases together: the human comments on semantic diffs, submits the
comments as a batch, and confirms or reopens resolutions; the agent reads submitted
rounds through `testx review`, edits the cases, and replies to each comment. Git remains
the source of truth and the review record stays local.

Sequence within the stage: (1) local review store and immutable rounds; (2) diff-review
comments and batch submission in the testxify UI; (3) the `testx review` CLI and
`testx-review` skill; (4) human confirmation and feedback export.

Scope:

- **Diff-mode comments only (v1)**: in the `testxify` Review view, humans can comment on
  a changed case, field, tag, or step, and add round-level remarks that are not tied to a
  specific change. Browse-mode comments are deferred. Comments are created as editable
  drafts; submitting the batch freezes a new round with its own id, the diff range,
  base/head revisions, working-tree fingerprints, and an optional round summary.
- **Semantic anchors**: a comment anchors on the case `id` and semantic path (field,
  tag, step index + field, or change side) plus a required quoted context snapshot, not a
  raw line number. Anchor status is computed automatically and persisted separately from
  the human flow status: `valid`, `changed` (target still exists but its value differs
  from the frozen quote, a UI hint only), `relocated` (step content found at another
  index), or `outdated` (target missing or ambiguous; never guessed). `outdated`
  comments are never auto-resolved and remain actionable for resolve/reopen/export.
  Round-level remarks cover requests that are not attached to an existing change.
- **Immutable rounds**: after submission the round's comments cannot be edited or
  deleted; new feedback creates a new round. Agent replies, status changes, and human
  confirmations are appended to the round. A round's lifecycle is
  `submitted -> claimed -> replied -> closed`, with per-comment flow states `submitted`,
  `replied`, `resolved`, `reopened`, and agent reply outcomes `addressed`,
  `needs-info`, or `declined`.
- **Local, Git-excluded store**: drafts, rounds, replies, confirmations, and feedback
  records live as plain schema-versioned files inside the repository's Git directory
  (for example `.git/testx/reviews/`), never in the committed case tree and never in a
  database. `state.json` holds only pointers; range directories are keyed by content
  snapshot pairs (`ranges/<baseSnapshot>..<headSnapshot>/`, each side
  `snap-v1-<sha256>` over raw `*.testx.yaml` case and `.testx.yaml` metadata bytes), so
  staging or committing identical content keeps comments attached while any case or
  metadata change yields a new snapshot range. Drafts live in `range.json` and are bound
  to their snapshot key; frozen change snapshots live once at range level under
  `changes/`; each round stores `round.json` referencing those range-level change files.
  Old drafts and rounds stay with their original snapshot and are shown separately from
  the current diff. Writes are atomic, rounds are claimed with a lease so two
  agent sessions do not process the same round, `testx review next --wait` watches the
  whole store directory, and the store is not touched by `testx testxify index` or the
  embedded static bundle.
- **Human confirmation**: an agent reply never auto-resolves a comment. A human
  confirms `resolved` or marks it `reopened` in the testxify UI; the agent-facing CLI
  cannot confirm resolutions. Single-comment confirm/reopen is in v1; batch confirmation
  is a planned follow-up once the workflow has settled.
- **Independent `testx review` command**: `testx review next [--wait] [--format=json]`
  returns and claims the next submitted round (optionally waiting for one);
  `testx review show <round-id>` and `list` inspect rounds and statuses;
  `testx review reply <comment-id>` records a structured agent reply (outcome, summary,
  changed case ids/files) and moves the round to `replied`; `testx review export` writes
  schema-versioned JSONL feedback records. All commands use `--format=json` and stable
  error codes. There is no `testx collab` command and no server bridge; the store files
  are the contract between the UI and CLI.
- **Opt-in review mode**: `testx testxify --review` (and `testx testxify serve --review`)
  starts the existing local server with comment routes enabled; the default command and
  the embedded CDN bundle stay read-only and expose no write endpoints. Review writes are
  loopback-only, token-protected, reject cross-origin mutations, and refuse to start when
  bound to a non-loopback host.
- **Review UI**: the Review view renders comment threads on the semantic diff, draft and
  submitted states, agent replies, validation status of changed cases, and
  confirm/reopen controls; it refreshes from the local store so agent replies and file
  changes appear without a full page reload. Localization (`en`, `zh-CN`) and URL routing
  follow existing UI conventions.
- **`testx-review` skill**: ships with this stage. It tells an agent how to run
  `testx review next` (or wait for a round), map every comment to concrete case edits,
  run `testx validate` and `testx fmt`, reply per comment with what changed, and leave
  resolution to the human. It must not modify unrelated cases, resolve its own replies,
  or claim success without validation. An active agent session can use `next --wait` to
  pick up a newly submitted round; otherwise the user invokes the skill to process
  pending rounds.
- **Feedback capture**: each round keeps all comments, anchors, optional
  category/severity, the agent's replies, the changed files and before/after case
  snapshots, validation results, and human resolved/reopened outcomes. A schema-versioned
  JSONL export (`testx review export`) makes the record available to later agent
  evaluation and improvement; v1 has no analytics backend and never writes review output
  into case files.

Acceptance criteria:

- In diff review mode, a human can create draft comments on changed cases/fields/tags/
  steps and submit them as a batch; drafts are invisible to `testx review next`, and the
  submitted round is immutable.
- `testx review next --format=json` claims the round; following the `testx-review` skill
  the agent edits cases, runs validation and formatting, and replies per comment; the UI
  shows replies and file changes without a full reload.
- An agent cannot resolve a comment through the CLI; only human confirmation in the UI
  transitions it to `resolved`, and `reopen` records the reversal.
- Comments record automatic anchor status (`valid`/`changed`/`relocated`/`outdated`)
  without auto-resolving outdated comments; invalid paths, stale or
  double claims, and writes against the default read-only server are rejected with stable
  error codes and no partial state.
- Local store files stay outside Git (`git status` remains clean), survive server
  restarts, and `testx review export` emits schema-versioned JSONL containing every
  comment and its outcome.
- Browse-mode comments and `testx collab` remain absent; default `testx testxify`,
  `testx testxify index`, and the embedded CDN bundle remain read-only with an unchanged
  `api.ts` / `embed.ts` surface.
- Unit tests cover store atomicity, content-addressed snapshots, anchor statuses and
  step relocation/outdating, round immutability and
  claims, reply/confirmation state transitions, and export; e2e covers the CLI/UI review
  loop without an external model; UAT covers human comment -> submit -> agent process and
  reply -> human confirm/reopen, including an outdated comment and a rejected write.

Delivered (v1):

- `testx testxify --review` review mode with the local Git-excluded store at
  `<git-dir>/testx/reviews/` (lock + atomic rename), draft comments on diff
  targets (case, field, tag, step/step field) and round-level remarks with side/quote
  anchors, immutable rounds, claims with a lease, per-comment replies
  (`addressed` / `needs-info` / `declined`), human confirm/reopen, automatic anchor
  status, and JSONL feedback export.
- `testx review next|list|show|reply|export` with `--format=json` and stable error codes
  `TX401`–`TX407`; the CLI cannot resolve or reopen comments.
- Review UI in the Review view with auto-refresh polling; default `testxify` and the
  embedded CDN bundle remain read-only.
- Unit tests (`src/testxify/review.test.ts`, `src/testxify/server.test.ts`) and e2e
  (`e2e/review.test.ts`); `skills/testx-review/SKILL.md` documents the agent workflow.
- JSON Schemas are the source of truth for review records:
  `schema/review-store@1.schema.json` (pointer-only index),
  `schema/review-range@1.schema.json` (range metadata and drafts),
  `schema/review-round@1.schema.json` (round, comments, anchors, replies, change refs),
  `schema/review-change@1.schema.json` (one per-change snapshot), and
  `schema/review-feedback@1.schema.json` (exported record); store reads/writes and
  exported feedback are validated against them, and `testx schema` prints all five.
- Follow-ups still open: batch confirmation/reopen, browse-mode comments, and a
  dedicated UAT case for the review loop.

### Stage 5 — Test plans and reference integrity

**Goal:** plans are files too and are validated against cases.

Scope:

- `plans/*.testx.yaml` with `schema: testx/plan@1`.
- Selection by explicit case id list (auditable, clear diff) and by tag expression
  (evaluated deterministically).
- Reference validation: plan -> case references must resolve; duplicate ids are errors.
- Plan diff highlights coverage added and removed.

Acceptance criteria:

- `validate` reports dangling references with the same location and hint quality as
  cases.
- Tag expressions are deterministic and documented.
- Plan diff reports coverage delta separately from individual case edits.

### Stage 6 — Agent enablement and migration

**Goal:** agent workflows are first-class and existing assets can move in.

Scope:

- Skills: `testx-author`, `testx-plan`, `testx-migrate`, plus the `testx-review` skill
  delivered in Stage 4, together with templates and examples.
- Migration importers from Excel / TestRail / Xray / CSV to the DSL, with a dry-run
  that reports validation results; source ids are preserved under `meta`.
- Keep `AGENTS.md` and the schema in sync with any DSL evolution.

Acceptance criteria:

- An agent can create a valid case from a requirement using only `testx` commands.
- Importer output passes `testx validate` and `testx fmt --check`.

### Stage 7 — Further extensions

- External JSON Schema files referenced from `.testx.yaml` for `meta.<namespace>` validation.
- Execution result import (for example JUnit XML) stored in a separate `runs/`
  directory or external system, keyed by case id — never written into case files.
- Cross-repository references and namespaces.

## Non-goals

- A test execution runner, scheduler, or environment manager.
- A multi-user SaaS platform, online database, or permission model beyond Git.
- A mandatory server-side registry; any aggregation or review state is local and optional.
- A browser-based full case editor, real-time multiplayer document editing, or a chat
  product; `testxify` collects diff review comments and shows replies, while content
  edits stay with agents and Git.
- Browse-mode comments in the first version of the review loop (deferred).
- A proposal/approval/apply workflow or a `testx collab` command or server bridge.
- A remote or internet-exposed review service; review mode is local-only and
  loopback-only.
- An agent runtime or orchestrator: TestX does not launch or wake coding agents; an
  active agent session reads submitted rounds through `testx review`.
- An analytics backend; feedback is captured locally and exported as JSONL on demand.

## Open questions

- Plan selection expression grammar and its evaluation rules.
- Details of the extension schema mechanism for `meta`.
- Priority and supported formats of migration importers.
- Anchor relocation rules and how much quoted context to retain for removed steps or
  cases.
- Batch confirmation/reopen UX (deferred from v1) and when a round should close.
- The exported feedback schema and which downstream evaluation or analysis pipeline
  consumes it; optional comment category/severity taxonomy.
- How to handle multiple concurrent agent sessions claiming rounds and comments on a
  diff range that has changed since submission.
- Whether comments made outside testxify (pull request or chat) should ever be imported
  into the review store.

## Progress log

- 2026-12-18: Stage 1 delivered — DSL v0, JSON Schema, YAML profile, `validate` / `fmt` /
  `show` / `new case` / `schema` commands, repository discovery, 42 tests. Runtime floor
  set to Node >= 24 (verified on 24 and 26); package manager switched to pnpm;
  unit tests colocated with source.
- 2026-12-18: Stage 2 delivered — unified `.testx.yaml` directory metadata/config,
  `testx diff <base>..<head>` semantic diff, `testx merge-driver` three-way
  field-level merge with `.gitattributes` registration, 88 tests total.
- 2026-12-18: Stage 3 delivered — read-only `testx testxify` local viewer with
  browser-side YAML parsing, lazy per-directory case loading, tag/priority/status/text
  filters, case detail rendering, semantic diff review consuming Stage 2 output, and
  optional `.testx/index.json` cache via `testx testxify index`; 95 unit tests and 4 e2e
  tests total.
- 2026-12-18: testxify index cache removed — `testx testxify serve` no longer reads or
  writes a `.testx/index.json` cache; the server scans the repository on demand
  (`buildRepoIndexAt`).
- 2026-12-18: docsify-style embedding — `testx testxify index` writes a deterministic
  `.testx/index.json` (no timestamp, no local directory name; `--check` detects
  staleness), `testx testxify hook install|uninstall` keeps it fresh from a marked
  pre-commit block (inserted before any `exec` line, CLI resolved from
  `git config testx.cli`, then the local binary, then `PATH`; hooks paths shared with
  other repositories are refused), and
  `pnpm build:web:cdn` (`vite build --mode cdn`) emits the self-mounting
  `dist/testxify/cdn/testxify.js` + `testxify.css` that a repository's own `index.html`
  loads from a CDN. The embedded data source `embed.ts` reads `.testx/index.json` and the
  case files relative to the page (or `data-base`), hides the Review tab, and stays
  read-only. The earlier build-time inlined static preview was dropped; 100 unit tests
  and 7 e2e tests total.
- 2026-12-21: Plan updated — inserted Stage 4 "Human–agent collaboration in `testxify`"
  (opt-in loopback collaboration mode, `testx collab` agent bridge, immutable proposal
  revisions reviewed in the UI with semantic diff, comments/decisions, atomic validated
  apply, review summary); renumbered former Stages 4–6 to 5–7 and recorded the
  corresponding decisions, non-goals, and open questions. No code changes; README
  roadmap synced.
- 2026-12-21: Plan revised — Stage 4 narrowed per design review: v1 comments only in
  `testxify` diff review (browse-mode deferred), independent `testx review` subcommand
  with `testx-review` skill, no `testx collab` command or server bridge, local
  Git-excluded store, immutable rounds, human-confirmed resolutions (batch confirmation
  deferred), and JSONL feedback export. Proposal/approval/apply workflow removed;
  decisions, non-goals, open questions, and README roadmap synced. No code changes.
- 2026-12-21: Stage 4 v1 delivered — local review store
  (`<git-dir>/testx/reviews/state.json`), `testx testxify --review` write mode with
  session-token/origin checks on loopback, Review view comment threads and round
  submission, `testx review next|list|show|reply|export` (`TX401`–`TX407`), JSONL
  feedback export, and the `testx-review` skill; unit and e2e coverage added. Docs
  (`README.md`, `docs/usage.md`, `docs/cli.md`, `docs/testxify.md`, `docs/development.md`)
  synced; follow-ups recorded above.
- 2026-12-21: Review record schemas added — `schema/review-store@1.schema.json`,
  `schema/review-round@1.schema.json`, `schema/review-feedback@1.schema.json`, wired
  into store validation and feedback export, exposed through `testx schema`, and
  covered by unit/CLI tests. `testx review next --wait` uses `fs.watch` with a fallback
  poll.
- 2026-12-21: Review store restructured for scale — `state.json` is now a pointer-only
  index; range directories `ranges/<base>..<head>/` are keyed by resolved revision ids
  (commit SHAs, or `index` / `worktree`) instead of mutable ref names; drafts live in
  `range.json`; each round has `round.json` plus one file per changed case under
  `changes/`. New schemas `review-range@1` and `review-change@1`; `review-round@1`
  references change files. `testx review next --wait` watches the whole reviews
  directory recursively (with a non-recursive watch and bounded poll as fallback).
  Docs, tests, and CLI schema listing synced.
- 2026-12-21: Review store redesigned for content-addressed snapshots — range keys
  `ranges/<baseSnapshot>..<headSnapshot>/` use `snap-v1-<sha256>` over raw
  `*.testx.yaml` case and `.testx.yaml` metadata bytes on each side, so
  `HEAD..WORKTREE`, `HEAD..INDEX`, and `HEAD~1..HEAD` share a range when their content
  matches; frozen change snapshots moved to range level (`changes/`) and are frozen when
  the range's first draft is created; drafts are bound to their `rangeKey` and stale
  snapshots are listed separately in `/api/review/state`; rounds reference range-level
  change files; anchors now require `side`/`quote` and store an automatic anchor status
  (`valid`/`changed`/`relocated`/`outdated`) separate from the human flow status
  (`orphaned` removed from flow states); `/api/diff` returns `rangeKey`, snapshot ids,
  and resolved revision ids; the Review UI groups outdated drafts/rounds separately and
  uses anchor-status chips; the old local store layout is not migrated. Schemas,
  tests, and docs synced.
- 2026-12-21: Directory review targets and metadata diff — intentional directory
  metadata changes (`.testx.yaml` in the root and subdirectories: `title`,
  `description`, `meta`, and other fields) are now part of the semantic diff
  (`dirMetas` in `testx diff --format=json` and `/api/diff`, plus
  `directory metadata ...` text output) and of frozen review snapshots; the Review diff
  tree lets directory nodes be selected and lists directory metadata entries under
  their directory, and comments can target a directory grouping (`kind: dir`) or a
  directory metadata field (`kind: dir` with `field`). `testx review` records,
  schemas, UI, and docs updated; case-level counts and summary cards stay unchanged.
- 2026-12-22: Review comment lifecycle decoupled from content snapshots — snapshots
  still freeze diff context and anchor status, but active comments no longer move to
  history when content changes: drafts for the requested review range stay in
  `drafts` across snapshots, unresolved older-snapshot rounds stay in `rounds`, and
  submitting binds a round to the latest content snapshot while collecting active
  drafts for that range from earlier snapshots. Only drafts from other review ranges
  go to `historyDrafts`, and fully resolved older-snapshot rounds go to
  `historyRounds`; reopening brings a round back to current rounds.
