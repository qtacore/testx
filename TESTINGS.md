# Testing and Verification

Every change to TestX must leave these checks green. The `test-agent` subagent (`.codebuddy/agents/test-agent.md`) owns running and reporting them before each commit; the main agent fixes any failure and re-delegates until all checks pass. If a check fails, report it instead of treating the change as done.

## Required checks

1. **Pre-commit check**: `pnpm pre-commit-check` (same logic as the Git pre-commit hook). Formats changed Markdown/TypeScript/YAML, lints changed TypeScript, and runs unit tests related to changed `src/` files. It must finish with no lint errors or test failures; keep any automatic fixes it applies.
2. **Unit tests (UT)**: `pnpm test`. The full unit test suite must pass.
3. **End-to-end tests (e2e)**: `pnpm test:e2e`. Builds `dist/` and runs the CLI against temporary repositories; the full suite must pass.
4. **UAT (user acceptance tests)**: agent-driven, described in `uat/README.md` and executed according to `uat/AGENTS.md` (there is no automated runner). Run the scope that fits the change: `smoke` for small changes, the affected cases for localized changes, and `full` before a release. Review `uat/.runs/<run-id>/report.md`: no `product-defect` may remain in the selected scope, and every case in scope must pass unless explicitly excluded. Never weaken cases, modify tracked files, or write results into case files to force a pass; run output stays under the gitignored `uat/.runs/`.
5. **Diff review consistency (conditional)**: when the change touches diff-related functionality, the UAT scope must include `uat/cases/testxify/diff-review-view-consistency.testx.yaml`, and `test-agent` must judge consistency between the changed diff data/behavior and the frontend display (page counts and tree, empty state, every semantic change rendered, old/new values, markers, strikethrough rules, and layout). Diff-related functionality includes the semantic diff engine (`src/diff/**`), the review view components/helpers (`src/testxify/web/components/CaseDiffView.tsx`, `DiffReview.tsx`, `DiffCaseTree.tsx`, `ReviewPanel.tsx`, `src/testxify/web/diff.ts`), diff-related styles and labels (`src/testxify/web/styles.css` and diff keys in `src/testxify/web/locales/**`), the `/api/diff` endpoint (`src/testxify/server.ts`), and Git range/case-version loading used by review (`src/repo/git.ts`). For changes outside those areas this case is not required; `test-agent` records the conditional check as `N/A` with the changed-file reason. Helper scripts and fixture invariants are documented in `uat/scripts/diff-review/README.md`.

## Definition of done

- `pnpm pre-commit-check`, `pnpm test`, and `pnpm test:e2e` all pass.
- The relevant UAT scope has been executed with no open product defects.
- When diff-related functionality changed, the diff review consistency case has been executed and its display-versus-data consistency judged; otherwise that conditional check is recorded as not applicable.
- Any remaining failure or blocked case is reported explicitly, not hidden.
