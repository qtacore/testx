# TestX

An AI-agent-friendly test management tool built on **test cases as code**.

Cases and plans live in the repository as structured files (TestX DSL), making them naturally decentralized, Git-versionable, and readable, writable, and self-validating for AI coding agents.

Current stage: DSL v0 + `testx` CLI (init / validate / fmt / show / schema / new case / diff / merge-driver / testxify / review), including opt-in local diff review comments and agent handoff.

Live viewer: <https://qtacore.github.io/testx/> (the embedded `testxify` UI browsing the example cases on GitHub Pages).

## Quick start

Requires Node.js `>= 24` and pnpm 10 (see [docs/development.md](docs/development.md) for the full toolchain and scripts).

```bash
pnpm install
pnpm build               # emit dist/ (CLI, testxify web UI, and CDN bundle)
node dist/cli.js validate
node dist/cli.js testxify
```

From source during development, run `node src/cli.ts <command>`. The published package is `@qtacore/testx`: run it with `npx @qtacore/testx <command>` or install it with `npm install -g @qtacore/testx` (the binary is still named `testx`).

## Documentation

| Document                                   | Contents                                                                                                |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| [usage.md](usage.md)                       | End-user guide: install, write cases, validate/format, view/review, Git workflow, troubleshooting       |
| [docs/dsl.md](docs/dsl.md)                 | TestX DSL (`case@1`), `.testx.yaml` directory metadata/config, `meta` namespaces, YAML profile          |
| [docs/cli.md](docs/cli.md)                 | CLI commands, exit codes, `fmt` behavior, error codes, and diagnostics                                  |
| [docs/diff-merge.md](docs/diff-merge.md)   | Semantic diff between Git revisions and the three-way merge driver                                      |
| [docs/testxify.md](docs/testxify.md)       | Viewer and diff review UI, local review comments, localization, embedded CDN bundle, GitHub Pages setup |
| [docs/development.md](docs/development.md) | Environment and scripts, directory layout, pre-commit check, CI/npm release, UAT                        |
| [TESTINGS.md](TESTINGS.md)                 | Required verification for every change: pre-commit check, unit tests, e2e, and UAT                      |
| [docs/plan.md](docs/plan.md)               | Working plan: decisions, scope boundaries, architecture, and roadmap                                    |

## Roadmap

1. `testxify`: visualization and review view (read-only viewer, semantic diff, and opt-in diff review comments with `testx review` handoff done; batch confirmation and further anchor refinements next)
2. Test plans and reference integrity validation
3. Agent skills and migration importers

See [docs/plan.md](docs/plan.md) for the detailed plan, decisions, and acceptance criteria.
