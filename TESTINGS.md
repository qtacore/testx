# Testing and Verification

Every change to TestX must leave these checks green. The `test-agent` subagent (`.codebuddy/agents/test-agent.md`) owns running and reporting them before each commit; the main agent fixes any failure and re-delegates until all checks pass. If a check fails, report it instead of treating the change as done.

## Required checks

1. **Pre-commit check**: `pnpm pre-commit-check` (same logic as the Git pre-commit hook). Formats changed Markdown/TypeScript/YAML, lints changed TypeScript, and runs unit tests related to changed `src/` files. It must finish with no lint errors or test failures; keep any automatic fixes it applies.
2. **Unit tests (UT)**: `pnpm test`. The full unit test suite must pass.
3. **End-to-end tests (e2e)**: `pnpm test:e2e`. Builds `dist/` and runs the CLI against temporary repositories; the full suite must pass.
4. **UAT (user acceptance tests)**: agent-driven, described in `uat/README.md` and executed according to `uat/AGENTS.md` (there is no automated runner). Run the scope that fits the change: `smoke` for small changes, the affected cases for localized changes, and `full` before a release. Review `uat/.runs/<run-id>/report.md`: no `product-defect` may remain in the selected scope, and every case in scope must pass unless explicitly excluded. Never weaken cases, modify tracked files, or write results into case files to force a pass; run output stays under the gitignored `uat/.runs/`.

## Definition of done

- `pnpm pre-commit-check`, `pnpm test`, and `pnpm test:e2e` all pass.
- The relevant UAT scope has been executed with no open product defects.
- Any remaining failure or blocked case is reported explicitly, not hidden.
