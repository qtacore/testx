# Diff review UAT helpers

Support scripts for `uat/cases/testxify/diff-review-view-consistency.testx.yaml`.
They generate a standalone Git fixture repository, capture annotated
screenshots and DOM facts from the built `testxify` review view, and check that
the semantic diff API data matches what the frontend renders.

All generated files stay under the UAT run directory (`uat/.runs/<run-id>/`);
the scripts never write into tracked paths or modify the developer's repository.

## Layout

- `build-fixture.mjs` - generates the fixture repository from the scenario
  definitions below into `--out=<dir>` using the built CLI's `fmt`.
- `fixture-server.mjs` - starts the built product's testxify server on the
  fixture root with a fixture-scoped `/api/index` (the fixture lives inside the
  main checkout, so the normal root discovery would resolve to the outer repo).
- `serve.mjs` - CLI wrapper around `fixture-server.mjs` for manual inspection.
- `capture.mjs` - starts the fixture server in-process (or uses `--url`), drives
  an isolated `agent-browser` session, captures screenshots with red outlines
  around changed elements, extracts DOM/styling/layout facts, and records the
  `/api/diff` payloads for all preset ranges in `data.json`.
- `check.mjs` - compares `data.json` API payloads with the rendered DOM, counts,
  tree, old/new markers, strikethrough rules, diagnostics, and layout; writes
  `consistency.json` and `consistency.md` and exits 1 on any mismatch.
- `build-report.mjs` - builds a static `report.html` contact sheet from
  `data.json` and `consistency.json` for the agent's visual review.

## Run sequence

Use a run directory such as `uat/.runs/<run-id>/workspaces/<case-id>/` for the
fixture and `uat/.runs/<run-id>/evidence/<case-id>/` for evidence:

```bash
node uat/scripts/diff-review/build-fixture.mjs \
  --out=uat/.runs/<run-id>/workspaces/<case-id>/repo \
  --cli=dist/cli.js
node dist/cli.js validate uat/.runs/<run-id>/workspaces/<case-id>/repo

node uat/scripts/diff-review/capture.mjs \
  --root=uat/.runs/<run-id>/workspaces/<case-id>/repo \
  --out=uat/.runs/<run-id>/evidence/<case-id>/diff-review \
  --project=.

node uat/scripts/diff-review/check.mjs \
  --data=uat/.runs/<run-id>/evidence/<case-id>/diff-review/data.json

node uat/scripts/diff-review/build-report.mjs \
  --data=uat/.runs/<run-id>/evidence/<case-id>/diff-review/data.json
```

For manual inspection, serve the fixture and open the printed URL:

```bash
node uat/scripts/diff-review/serve.mjs \
  --root=uat/.runs/<run-id>/workspaces/<case-id>/repo \
  --project=. --port=4174
```

Requirements: a built product (`pnpm build`; `--project` selects the target
product root, defaulting to this checkout) and `agent-browser` on `PATH` with a
headless Chromium available. `check.mjs` expects the capture to use the default
`--range=base..format` and the fixture invariants listed below.

## Fixture history and ranges

| Range              | Content                                                                 |
| ------------------ | ----------------------------------------------------------------------- |
| `base..format`     | All equivalence classes: 3 added, 2 removed, 36 modified, 3 format-only |
| `base..semantic`   | Semantic changes only: 3 added, 2 removed, 36 modified                  |
| `semantic..format` | Formatting-only changes only: 3 format-only                             |
| `format..format`   | Empty diff (empty-state rendering)                                      |

The two unchanged baseline cases (`unchanged/stable-checkout-flow.testx.yaml`,
`account/stable-profile-menu.testx.yaml`) exist in every commit and must never
appear in a diff. The fixture passes `testx validate`; the format-only files are
intentionally non-canonical on the `format` commit, so `testx fmt --check` is
expected to fail there. Because the fixture lives inside the checkout, pass its
path as a positional target to `testx validate` (`--root=<fixture>` resolves to
the outer repository through the outermost `.testx.yaml`).

If the fixture scenarios or invariants change, update `EXPECTED_RANGES` and
`UNCHANGED_BASELINES` in `check.mjs` together with the case expectations and
the capture case list.

## Equivalence classes

### Top-level change kinds

| Class                                         | File                                            | Expected diff                                              |
| --------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------- |
| Added, required fields only                   | `inventory/stock-threshold-alert.testx.yaml`    | `added` with minimal case data                             |
| Added, full surface                           | `inventory/restock-request-approval.testx.yaml` | `added` with tags, description, preconditions, notes, meta |
| Added, CJK content                            | `localization/order-cancel-confirm.testx.yaml`  | `added` with Chinese title/description/steps/meta          |
| Removed, rich case                            | `legacy/promo-code-stacking.testx.yaml`         | `removed`; base data rendered                              |
| Removed, minimal case                         | `legacy/promo-code-expiry.testx.yaml`           | `removed`; base data rendered                              |
| Format-only, key/tag order + quotes + comment | `account/email-verification.testx.yaml`         | `formatOnly`                                               |
| Format-only, whitespace + step key order      | `account/session-expiry.testx.yaml`             | `formatOnly`                                               |
| Format-only, tag order + quotes               | `account/password-strength.testx.yaml`          | `formatOnly`                                               |

### Modified: header and scalar metadata fields

| Class                                   | File                                       | Expected diff                        |
| --------------------------------------- | ------------------------------------------ | ------------------------------------ |
| Title changed only                      | `account/profile-display-name.testx.yaml`  | field `title`                        |
| Description changed (multiline old/new) | `account/profile-bio.testx.yaml`           | field `description`                  |
| Description added                       | `account/profile-pronouns.testx.yaml`      | field `description` (head only)      |
| Description removed                     | `account/profile-legacy-field.testx.yaml`  | field `description` (base only)      |
| Status changed only                     | `account/lifecycle-status.testx.yaml`      | field `status` (`draft` -> `active`) |
| Priority changed + owner added          | `account/priority-owner-update.testx.yaml` | fields `priority`, `owner`           |
| Owner removed                           | `account/owner-unassigned.testx.yaml`      | field `owner` (base only)            |

### Modified: tags

| Class                         | File                                     | Expected diff                        |
| ----------------------------- | ---------------------------------------- | ------------------------------------ |
| Tags added and removed        | `catalog/filter-by-brand.testx.yaml`     | tags `+regression -smoke`            |
| Tags removed entirely         | `catalog/search-autocomplete.testx.yaml` | tags removed; head has no tags field |
| Tags added where none existed | `catalog/compare-products.testx.yaml`    | tags added; base has no tags field   |

### Modified: preconditions

| Class                                | File                                           | Expected diff                                           |
| ------------------------------------ | ---------------------------------------------- | ------------------------------------------------------- |
| Preconditions item added and removed | `checkout/cart-total.testx.yaml`               | `preconditions` sequence diff                           |
| Preconditions field added            | `checkout/cart-coupon.testx.yaml`              | `preconditions` in other-fields fallback (no base list) |
| Preconditions field removed entirely | `checkout/cart-gift-wrap.testx.yaml`           | `preconditions` in other-fields fallback (no head list) |
| Preconditions emptied to `[]`        | `checkout/cart-empty-preconditions.testx.yaml` | sequence diff with removed items                        |
| Preconditions reordered              | `checkout/cart-shared-state.testx.yaml`        | sequence diff shows add + remove of the moved item      |

### Modified: steps

| Class                                     | File                                    | Expected diff                                          |
| ----------------------------------------- | --------------------------------------- | ------------------------------------------------------ |
| Step `action` modified                    | `orders/create-order.testx.yaml`        | `modified` step, field `action`                        |
| Step `expect` modified                    | `orders/cancel-order.testx.yaml`        | `modified` step, field `expect`                        |
| Step `note` added, removed, modified      | `orders/refund-order.testx.yaml`        | three `modified` steps, field `note`                   |
| Step `expect` removed                     | `orders/ship-order.testx.yaml`          | `modified` step, `from` only                           |
| All step fields modified + `expect` added | `orders/track-order.testx.yaml`         | action/expect/note on one step, expect-only on another |
| Steps added in the middle and at the end  | `orders/archive-order.testx.yaml`       | `added@1`, `added@3`                                   |
| Step removed in the middle                | `orders/split-shipment.testx.yaml`      | `removed@1`                                            |
| Steps reordered only                      | `orders/reorder-steps.testx.yaml`       | `reordered` (moved badge)                              |
| Combined step modified + added            | `orders/combined-step-edits.testx.yaml` | `modified@1`, `added@3`                                |

### Modified: meta, combined, and moved

| Class                                                         | File                                                                              | Expected diff                                                                 |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Meta added where none existed                                 | `reports/sales-dashboard.testx.yaml`                                              | field `meta` (head only)                                                      |
| Meta removed entirely                                         | `reports/inventory-report.testx.yaml`                                             | field `meta` (base only)                                                      |
| Meta deep change (scalars, arrays, nested objects, multiline) | `reports/export-report.testx.yaml`                                                | field `meta` with old/new JSON                                                |
| Every change type in one case                                 | `checkout/order-summary.testx.yaml`                                               | title, description, status, priority, owner, tags, preconditions, steps, meta |
| Pure move between directories                                 | `moved/contact-details.testx.yaml` (from `account/contact-details.testx.yaml`)    | `modified` with `fromFile` only                                               |
| Move plus title change and added step                         | `orders/shipping-address.testx.yaml` (from `account/shipping-address.testx.yaml`) | `fromFile`, field `title`, `added@2`                                          |
| Root-level case (no directory)                                | `root-health-check.testx.yaml`                                                    | field `title`, grouped at tree root                                           |

### Modified: layout and content stress

| Class                                                      | File                                            | Expected diff                      |
| ---------------------------------------------------------- | ----------------------------------------------- | ---------------------------------- |
| Long title, description with long URL, long step text      | `stress/long-content.testx.yaml`                | wrapping and overflow              |
| 12 -> 13 steps with middle edits                           | `stress/many-steps.testx.yaml`                  | long page, `modified@4`, `added@8` |
| 13 tags, 10 preconditions                                  | `stress/many-tags-preconditions.testx.yaml`     | tag/precondition wrapping          |
| CJK title, description, steps, meta                        | `stress/unicode-content.testx.yaml`             | unicode rendering                  |
| Multiline block scalars, Markdown, YAML special characters | `stress/multiline-and-special-chars.testx.yaml` | multiline and escaped values       |
