# TestX UAT

User acceptance tests for TestX itself. UAT cases are TestX cases (`case@1`) stored under
`uat/cases/` and executed by a dedicated, agent-driven executor defined in `uat/AGENTS.md`.
There is no automated UAT runner: TestX manages the definitions, review, and traceability;
the agent executes the steps and records evidence.

## Scope and division with e2e

UAT complements the deterministic checks in `pnpm test` and `pnpm test:e2e`:

- `e2e/` covers repeatable CLI behaviour against temporary repositories and runs in CI.
- `uat/` covers acceptance journeys that are intentionally not automated, for example
  judgement-heavy workflows, exploratory scenarios, agent-facing ergonomics, docs and error
  message quality, or cross-surface journeys with subjective expectations.

Add a case here only when an agent can judge it better than a fixed e2e assertion. If a UAT
case becomes deterministic enough to automate, move it to the unit or e2e suites instead.

## Layout

- `uat/.testx.yaml` - directory metadata and the optional `meta.uat` namespace.
- `uat/cases/**/*.testx.yaml` - UAT cases, one case per file. Group cases by area in
  subdirectories, adding `.testx.yaml` metadata there when useful.
- `uat/AGENTS.md` - contract for the dedicated UAT executor agent: inputs, procedure,
  evidence rules, guardrails, and report format.
- `uat/.runs/` - local run output (gitignored, hidden from the TestX scanner and Prettier):
  one `<UTC timestamp>-<short sha>/` directory per run containing `report.json`,
  `report.md`, `evidence/`, and temporary `workspaces/`.

## Authoring cases

Create a skeleton with the CLI:

```bash
node src/cli.ts new case --dir=uat/cases/<area> --title="..." --tag=uat-smoke --priority=P1
node src/cli.ts fmt
node src/cli.ts validate
node src/cli.ts fmt --check
```

Conventions:

- The title states the user-visible outcome; steps describe observable actions; `expect`
  states an objectively judgeable result. Avoid implementation details and source line
  references that go stale. Put starting state in `preconditions` and non-normative hints
  in step `note`.
- Every step with `expect` is a judgement unit: the executor records a verdict and evidence
  for each one.
- Tag cases that belong to the pre-release smoke subset with `uat-smoke`. The full suite is
  every case under `uat/cases/`; regression-only cases omit `uat-smoke`.
- Optional `meta.uat` hints describe the product surface and required environment
  capabilities (see `uat/.testx.yaml`). They are optional; the standard case fields remain
  authoritative.
- Case files use lowercase English hyphenated names and must stay canonically formatted.

Example:

```yaml
schema: testx/case@1
id: <uuid>
title: ...
status: active
priority: P1
tags:
  - uat-smoke
  - cli
preconditions:
  - ...
steps:
  - action: ...
    expect: ...
meta:
  uat:
    surface: cli
    environment:
      - temp-git-repo
```

## Running UAT

Hand the executor contract and a scope to the dedicated agent, for example:

> Execute the UAT described in `uat/AGENTS.md` for revision `HEAD` with scope `smoke`.

Scope forms:

- `full` - all cases under `uat/cases/`.
- `smoke` - cases tagged `uat-smoke`.
- an explicit list of case files or case ids.

The executor builds the target revision, runs each selected case in an isolated workspace,
saves evidence, and writes a report under `uat/.runs/<run-id>/`. Run output is never
committed and never written back into case files.

## Release flow

- Before a release, run the full UAT suite against the release candidate and review
  `report.md`.
- For smaller changes, run the smoke subset or the affected cases explicitly.
- A `product-defect` finding in the selected scope blocks release sign-off until it is
  fixed or explicitly waived in the report.
- UAT results complement, not replace, `pnpm test`, `pnpm test:e2e`, and CI checks.
