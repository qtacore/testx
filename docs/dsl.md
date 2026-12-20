# TestX DSL

Test cases live in the repository as structured `.testx.yaml` files (TestX DSL, `case@1`) and are managed with the `testx` CLI. This document covers the case format, `.testx.yaml` directory metadata/config, `meta` namespaces, and the strict YAML profile.

## TestX DSL (case@1)

```yaml
schema: testx/case@1
id: 991ed8ae-07fd-47f7-aaa0-5159454bae0b # immutable UUID; moving the file does not change it
title: Login succeeds with valid credentials
status: active # draft | active | deprecated
priority: P0 # P0 | P1 | P2 | P3
owner: eeelin
tags: # unordered set, sorted when formatted
  - auth
  - smoke
preconditions:
  - Account is registered and not locked
steps: # ordered and order-sensitive
  - action: Open /login
    expect: Show username and password inputs
meta: # organization extension area, keyed by namespace
  requirement: PROJ-1234
```

Required: `schema`, `id`, `title`, `steps`. `id` is generated as a UUID (`testx new case`). Undefined fields are not allowed at the top level or inside steps; extension fields always go under `meta.<namespace>`. See `schema/case@1.schema.json` and `schema/dir@1.schema.json` for the full constraints, or run `testx schema case` / `testx schema dir`.

`tags` and `meta` serve different purposes:

- `tags` are flat, constrained labels (`[a-z0-9-]`, unique) for classification, filtering, and selection (e.g. `auth`, `smoke`).
- `meta` is a namespace-keyed extension area for structured organization data (e.g. requirement links, Jira metadata) defined outside the core schema. Every namespace used in a case must be declared in an applicable `.testx.yaml` (its directory or an ancestor).

## Directory metadata and configuration (`.testx.yaml`)

Every `.testx.yaml` file is validated against `schema/dir@1.schema.json`, describes its directory, and may declare `meta` namespaces. Any directory containing `.testx.yaml` is a case directory; the outermost `.testx.yaml` marks the repository root:

```yaml
schema: testx/dir@1
title: Project test cases
description: All cases for the project
meta:
  requirement:
    description: Requirement identifier from the issue tracker
    schema:
      type: string
      pattern: '^[A-Z]+-[0-9]+$'
```

- `schema`: required version header, fixed to `testx/dir@1`; full constraints are defined in `schema/dir@1.schema.json` (or run `testx schema dir`).
- `title` / `description`: optional directory metadata.
- `meta`: optional map of allowed `meta` namespaces for cases in this directory and its subdirectories. Each namespace key must match `^[a-z][a-z0-9-]*$` and contains:
  - `description` (optional string)
  - `schema` (required inline JSON Schema 2020-12 used to validate `meta.<namespace>` values; external schema files may be supported later)

Declarations in the root `.testx.yaml` apply to the whole repository; a closer `.testx.yaml` overrides declarations from ancestors for its own subtree. Undeclared namespaces in a case fail validation with `TX301`; values that do not satisfy the namespace schema fail with `TX302`. Invalid `.testx.yaml` metadata, configuration, or namespace schema definitions fail with `TX011`. The former `testx/config@1` root config schema is retired; all `.testx.yaml` files now use `testx/dir@1`.

### YAML Profile (strict subset)

Parsed as YAML 1.2 with additional restrictions: no multi-document files, no anchors/aliases, no explicit tags, no duplicate keys, no tab indentation, and no non-mapping root. There is only one reason for these rules: such features make field-level merges and semantic diffs unpredictable.

Watch YAML implicit types: `1.10` is parsed as the number `1.1`; quote values when you need a string.
