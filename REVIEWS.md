# TestX - Review Checklist

A quick checklist of things agents must verify on every change. See `AGENTS.md` for the full conventions.

## Run the automated check

- [ ] Run `pnpm pre-commit-check` (formats, lints, and tests changed files; covers Markdown/TypeScript/YAML Prettier, ESLint, and related unit tests).
- [ ] For behavior changes, also run `pnpm test` and `pnpm typecheck`.
- [ ] Never bypass the hook with `--no-verify`; if the hook is not active, run `pnpm hooks:install`.

## Check manually

- [ ] English only for code, comments, docs, CLI messages, test data, and commit messages. Only exception: localized Web UI copy under `src/testxify/web/locales/`.
- [ ] Error codes are a stable contract: only add new codes; never rename or reuse retired ones.
- [ ] JSON Schema and validation logic change together (`schema/*.json` is the source of truth).
- [ ] `fmt` keeps format idempotence and the round-trip safety check intact.
- [ ] Case files stay canonically formatted (`testx fmt --check`) and use lowercase English hyphenated names; `.testx.yaml` metadata/config files use Prettier.
- [ ] Every `meta` namespace in a case is declared with an inline JSON Schema in an applicable `.testx.yaml` (directory or ancestor).
- [ ] Strict ESM TypeScript (NodeNext): keep `.ts` import extensions and avoid `any`.
- [ ] Behavior changes are covered by tests.
- [ ] Do not edit `dist/` by hand; regenerate it with `pnpm build` / `pnpm build:web`.
- [ ] Web frontend changes stay in `src/testxify/web/` (no handwritten JS under `assets/`); keep `locales/en.ts` and `locales/zh-cn.ts` keys in sync and leave case data, DSL enum values, and server error messages untranslated.
- [ ] `testxify` stays read-only; do not add write endpoints without an explicit `serve --write` design.
