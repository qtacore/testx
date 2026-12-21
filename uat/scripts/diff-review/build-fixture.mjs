#!/usr/bin/env node
/**
 * Builds a self-contained Git fixture repository whose history contains one
 * representative per semantic-diff equivalence class for exercising the
 * testxify diff review view.
 *
 * Commits:
 *   base      canonical base cases (plus unchanged baseline cases)
 *   semantic  added/removed/modified cases (no format-only changes)
 *   format    format-only rewrites on top of semantic (tagged `format` too)
 *
 * The fixture is always written outside the tracked tree (for UAT, under the
 * run workspace):
 *
 *   node uat/scripts/diff-review/build-fixture.mjs \
 *     --out=uat/.runs/<run-id>/workspaces/<case-id>/repo \
 *     [--cli=<product-root>/dist/cli.js] [--project=<product-root>]
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { stringify } from 'yaml';

const here = dirname(fileURLToPath(import.meta.url));
const defaultProjectRoot = resolve(here, '..', '..', '..');

const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    project: { type: 'string' },
    cli: { type: 'string' },
  },
});

if (values.out === undefined || values.out.trim() === '') {
  console.error('missing required option: --out=<fixture-repo-dir>');
  process.exit(2);
}

const projectRoot = resolve(values.project ?? defaultProjectRoot);
const repoDir = resolve(values.out);
const cliPath = resolve(values.cli ?? join(projectRoot, 'dist', 'cli.js'));

if (!existsSync(cliPath)) {
  console.error(`testx CLI not found: ${cliPath} (build the product first or pass --cli)`);
  process.exit(2);
}

const uuid = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const step = (action, expect, note) => {
  const result = { action };
  if (expect !== undefined) result.expect = expect;
  if (note !== undefined) result.note = note;
  return result;
};

const caseData = (id, fields) => {
  const result = { schema: 'testx/case@1', id: uuid(id), title: fields.title };
  for (const key of ['status', 'priority', 'owner', 'tags', 'description', 'preconditions', 'steps', 'meta']) {
    if (fields[key] !== undefined) result[key] = fields[key];
  }
  return result;
};

const writeText = (file, text) => {
  const abs = join(repoDir, file);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, text, 'utf8');
};

const writeCase = (file, data) => {
  writeText(file, stringify(data, { lineWidth: 0, blockQuote: true }));
};

const removeFile = (file) => {
  unlinkSync(join(repoDir, file));
};

const run = (command, args, cwd = repoDir) => {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed:\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout;
};

const git = (...args) => run('git', ['-c', 'core.hooksPath=/dev/null', ...args]);

const formatRepo = () => {
  run(process.execPath, [cliPath, 'fmt', '--root', repoDir], process.cwd());
};

// ---------------------------------------------------------------------------
// Directory metadata and namespace schemas (validated by testx validate)
// ---------------------------------------------------------------------------

const rootMeta = {
  schema: 'testx/dir@1',
  title: 'Diff review fixture',
  description: 'Local fixture repository covering semantic diff equivalence classes for the testxify diff view',
  meta: {
    jira: {
      description: 'Issue tracker link and classification',
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['key'],
        properties: {
          key: { type: 'string', pattern: '^[A-Z][A-Z0-9]+-[0-9]+$' },
          type: { type: 'string', enum: ['story', 'bug', 'task'] },
          epic: { type: 'string', pattern: '^[A-Z][A-Z0-9]+-[0-9]+$' },
          labels: {
            type: 'array',
            uniqueItems: true,
            items: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*$' },
          },
        },
      },
    },
    automation: {
      description: 'Automation coverage',
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['status'],
        properties: {
          status: { type: 'string', enum: ['manual', 'automated', 'flaky'] },
          script: { type: 'string' },
          ci: { type: 'boolean' },
          'runtime-minutes': { type: 'integer' },
        },
      },
    },
    platform: {
      description: 'Platforms the case must be executed on',
      schema: {
        type: 'array',
        minItems: 1,
        uniqueItems: true,
        items: { type: 'string', enum: ['web', 'ios', 'android', 'api'] },
      },
    },
    risk: {
      description: 'Risk level',
      schema: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
    },
    version: {
      description: 'Product version under test',
      schema: { type: 'string', pattern: '^[0-9]+\\.[0-9]+(\\.[0-9]+)?$' },
    },
    requirement: {
      description: 'Requirement identifier',
      schema: { type: 'string', pattern: '^[A-Z]+-[0-9]+$' },
    },
    'test-data': {
      description: 'Fixtures the case needs',
      schema: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['fixture'],
          properties: {
            fixture: { type: 'string' },
            count: { type: 'integer' },
            seeded: { type: 'boolean' },
          },
        },
      },
    },
    audit: {
      description: 'Arbitrary nested metadata for layout stress cases',
      schema: { type: 'object', additionalProperties: true },
    },
  },
};

const dirTitles = {
  account: 'Account',
  catalog: 'Catalog',
  checkout: 'Checkout',
  inventory: 'Inventory',
  legacy: 'Legacy',
  localization: 'Localization',
  moved: 'Moved cases',
  orders: 'Orders',
  reports: 'Reports',
  stress: 'Stress cases',
  unchanged: 'Unchanged',
};

const writeMetadata = () => {
  writeText('.testx.yaml', stringify(rootMeta, { lineWidth: 0 }));
  for (const [dir, title] of Object.entries(dirTitles)) {
    writeText(`${dir}/.testx.yaml`, stringify({ schema: 'testx/dir@1', title }, { lineWidth: 0 }));
  }
};

// ---------------------------------------------------------------------------
// Scenarios: one representative per equivalence class
// ---------------------------------------------------------------------------

const longTitleBase = 'Order summary recalculates subtotal, shipping, tax, and grand total after every cart change';
const longTitleHead =
  'Order summary recalculates subtotal, shipping, tax, grand total, and savings after every cart change';

const manyBaseSteps = Array.from({ length: 12 }, (_, index) =>
  step(`Perform operation ${index + 1} on the order`, `Result ${index + 1} is shown in the order timeline`),
);
const manyHeadSteps = manyBaseSteps.map((item, index) =>
  index === 4 ? step('Perform operation 5 on the order with an updated priority', item.expect) : item,
);
manyHeadSteps.splice(8, 0, step('Insert an audit note after operation 8', 'The audit note is visible to reviewers'));

const manyBaseTags = [
  'alpha',
  'beta',
  'gamma',
  'delta',
  'epsilon',
  'zeta',
  'eta',
  'theta',
  'iota',
  'kappa',
  'lambda',
  'mu',
];
const manyHeadTags = [...manyBaseTags.filter((tag) => tag !== 'alpha' && tag !== 'epsilon'), 'nu', 'xi', 'omicron'];
const manyBasePreconditions = Array.from({ length: 8 }, (_, index) => `Precondition ${index + 1} is satisfied`);
const manyHeadPreconditions = [
  ...manyBasePreconditions.filter((_, index) => index !== 2),
  'Precondition 9 is satisfied',
  'Precondition 10 is satisfied',
];

const scenarios = [
  // --- added -------------------------------------------------------------
  {
    kind: 'added',
    file: 'inventory/stock-threshold-alert.testx.yaml',
    head: caseData(1, {
      title: 'Low stock threshold triggers a restock alert',
      steps: [
        step('Set the stock threshold of sku-2001 to 5 and reduce stock to 4', 'An alert appears in the restock queue'),
      ],
    }),
  },
  {
    kind: 'added',
    file: 'inventory/restock-request-approval.testx.yaml',
    head: caseData(2, {
      title: 'Restock request requires manager approval before ordering',
      status: 'active',
      priority: 'P1',
      owner: 'ops.team@example.com',
      tags: ['inventory', 'restock', 'smoke'],
      description:
        'Covers the full case surface for a newly added case:\n- optional metadata fields\n- preconditions\n- multi-step flow with notes\n- nested meta namespaces',
      preconditions: ['The warehouse service is running', 'The sku-2001 stock is below its threshold'],
      steps: [
        step('Open the restock queue', 'The low stock alert for sku-2001 is listed'),
        step(
          'Create a restock request for 20 units',
          'The request status is pending approval',
          'Managers receive a review task',
        ),
        step(
          'Approve the request as the operations manager',
          'The request status becomes approved and a purchase order draft is created',
        ),
      ],
      meta: {
        requirement: 'OPS-412',
        jira: { key: 'OPS-412', type: 'story', labels: ['inventory', 'restock'] },
        automation: { status: 'manual' },
        platform: ['web', 'api'],
        risk: 'medium',
      },
    }),
  },
  {
    kind: 'added',
    file: 'localization/order-cancel-confirm.testx.yaml',
    head: caseData(3, {
      title: '取消订单后提示退款到账时间',
      status: 'active',
      priority: 'P1',
      owner: 'cn.qa@example.com',
      tags: ['localization', 'order', 'zh-cn'],
      description: '验证中文文案在中英文混排场景下的显示效果。\n包含标点、数字 128.00 和按钮名称“确认取消”。',
      preconditions: ['用户已登录并有一笔已支付订单', '订单尚未发货'],
      steps: [
        step('打开订单详情页', '页面显示“待发货”状态和“取消订单”按钮'),
        step(
          '点击“取消订单”并在弹窗中选择“确认取消”',
          '页面提示“退款将在 1-3 个工作日内原路退回”',
          '按钮置灰，不能重复取消',
        ),
      ],
      meta: { version: '3.1', risk: 'medium', platform: ['web'] },
    }),
  },

  // --- removed -----------------------------------------------------------
  {
    kind: 'removed',
    file: 'legacy/promo-code-stacking.testx.yaml',
    base: caseData(4, {
      title: 'Legacy promotion codes cannot be stacked on one order',
      status: 'deprecated',
      priority: 'P2',
      owner: 'legacy.team@example.com',
      tags: ['legacy', 'promotion', 'removed-flow'],
      description:
        'Deprecated coverage kept for the legacy promotion engine.\nThe rule is no longer enforced after the pricing rewrite.',
      preconditions: [
        'The legacy pricing engine is enabled',
        'The cart contains one eligible item',
        'The account has two active promotion codes',
      ],
      steps: [
        step('Apply the first promotion code at checkout', 'The subtotal decreases by the first code discount'),
        step(
          'Apply the second promotion code',
          'An error explains that only one code can be used',
          'The field keeps the first code',
        ),
        step('Submit the order', 'The order is created with the first promotion only'),
      ],
      meta: {
        jira: { key: 'PROJ-777', type: 'story', labels: ['legacy'] },
        risk: 'low',
        'test-data': [{ fixture: 'legacy-promo-codes', count: 2, seeded: true }],
      },
    }),
  },
  {
    kind: 'removed',
    file: 'legacy/promo-code-expiry.testx.yaml',
    base: caseData(5, {
      title: 'Expired promotion code is rejected',
      steps: [step('Apply an expired promotion code', 'An error explains that the code has expired')],
    }),
  },

  // --- format-only -------------------------------------------------------
  {
    kind: 'formatOnly',
    file: 'account/email-verification.testx.yaml',
    base: caseData(6, {
      title: 'Email verification link expires after 24 hours',
      status: 'active',
      priority: 'P1',
      tags: ['email', 'verify'],
      steps: [
        step('Request a verification email', 'A verification email arrives within 1 minute'),
        step('Open the verification link from the email', 'The account is marked as verified'),
      ],
    }),
    rawHead: `# Reordered and re-quoted by hand; testx fmt normalizes both sides to the same data
title: "Email verification link expires after 24 hours"
id: ${uuid(6)}
schema: 'testx/case@1'
priority: P1
status: "active"
tags:
  - verify
  - email
steps:
  - expect: 'A verification email arrives within 1 minute'
    action: "Request a verification email"
  - action: 'Open the verification link from the email'
    expect: "The account is marked as verified"
`,
  },
  {
    kind: 'formatOnly',
    file: 'account/session-expiry.testx.yaml',
    base: caseData(7, {
      title: 'Session expires after 30 minutes of inactivity',
      status: 'active',
      priority: 'P2',
      description: 'The session is invalidated and the user is redirected to the login page.',
      steps: [
        step(
          'Sign in and leave the page idle for 30 minutes',
          'The session expires and the next request redirects to login',
        ),
        step('Sign in and stay active for 30 minutes', 'The session remains valid'),
      ],
    }),
    rawHead: `schema: testx/case@1
id: ${uuid(7)}
title: Session expires after 30 minutes of inactivity

status: active
priority: P2
description: The session is invalidated and the user is redirected to the login page.

steps:
  - expect: The session expires and the next request redirects to login
    action: Sign in and leave the page idle for 30 minutes
  - action: Sign in and stay active for 30 minutes
    expect: The session remains valid
`,
  },
  {
    kind: 'formatOnly',
    file: 'account/password-strength.testx.yaml',
    base: caseData(8, {
      title: 'Password strength indicator updates while typing',
      status: 'active',
      priority: 'P2',
      tags: ['account', 'password', 'security'],
      steps: [
        step('Type a password with 8 characters, one digit, and one symbol', 'The strength indicator shows Strong'),
        step('Delete the symbol', 'The strength indicator drops to Medium'),
      ],
    }),
    rawHead: `schema: testx/case@1
id: ${uuid(8)}
title: 'Password strength indicator updates while typing'
status: 'active'
priority: 'P2'
tags:
  - security
  - account
  - password
steps:
  - action: 'Type a password with 8 characters, one digit, and one symbol'
    expect: "The strength indicator shows Strong"
  - action: "Delete the symbol"
    expect: 'The strength indicator drops to Medium'
`,
  },

  // --- modified: header and scalar metadata fields -----------------------
  {
    kind: 'modified',
    file: 'account/profile-display-name.testx.yaml',
    base: caseData(10, {
      title: 'Profile display name can be edited from the account page',
      status: 'active',
      priority: 'P2',
      owner: 'profile.qa@example.com',
      tags: ['account', 'profile'],
      description: 'The display name updates across the sign-in surfaces.',
      steps: [
        step(
          'Open account settings and enter the display name Ada QA',
          'The display name is saved and shown in the profile menu',
        ),
      ],
    }),
    head: caseData(10, {
      title: 'Profile display name can be edited from account settings',
      status: 'active',
      priority: 'P2',
      owner: 'profile.qa@example.com',
      tags: ['account', 'profile'],
      description: 'The display name updates across the sign-in surfaces.',
      steps: [
        step(
          'Open account settings and enter the display name Ada QA',
          'The display name is saved and shown in the profile menu',
        ),
      ],
    }),
  },
  {
    kind: 'modified',
    file: 'account/profile-bio.testx.yaml',
    base: caseData(11, {
      title: 'Profile bio rejects unsupported formatting',
      status: 'active',
      priority: 'P3',
      description: 'Verifies that the profile bio is saved with plain text only.',
      steps: [
        step('Paste a bio containing Markdown bold markers', 'The bio is saved as plain text without formatting'),
      ],
    }),
    head: caseData(11, {
      title: 'Profile bio rejects unsupported formatting',
      status: 'active',
      priority: 'P3',
      description:
        'Verifies that the profile bio is saved with plain text only.\nLeading and trailing whitespace is trimmed before saving.',
      steps: [
        step('Paste a bio containing Markdown bold markers', 'The bio is saved as plain text without formatting'),
      ],
    }),
  },
  {
    kind: 'modified',
    file: 'account/profile-pronouns.testx.yaml',
    base: caseData(12, {
      title: 'Profile pronouns are visible to teammates',
      status: 'active',
      priority: 'P3',
      steps: [step('Select they/them on the profile page and save', 'Teammates see they/them on the profile card')],
    }),
    head: caseData(12, {
      title: 'Profile pronouns are visible to teammates',
      status: 'active',
      priority: 'P3',
      description: 'Teammates can see the pronouns selected by the account owner on the profile card.',
      steps: [step('Select they/them on the profile page and save', 'Teammates see they/them on the profile card')],
    }),
  },
  {
    kind: 'modified',
    file: 'account/profile-legacy-field.testx.yaml',
    base: caseData(13, {
      title: 'Legacy profile headline is hidden from other users',
      status: 'active',
      priority: 'P3',
      description: 'Kept for accounts created before the profile migration.',
      steps: [step('Open a legacy account profile as a teammate', 'The headline field is not rendered')],
    }),
    head: caseData(13, {
      title: 'Legacy profile headline is hidden from other users',
      status: 'active',
      priority: 'P3',
      steps: [step('Open a legacy account profile as a teammate', 'The headline field is not rendered')],
    }),
  },
  {
    kind: 'modified',
    file: 'account/lifecycle-status.testx.yaml',
    base: caseData(14, {
      title: 'Account status changes when email is confirmed',
      status: 'draft',
      priority: 'P1',
      tags: ['account', 'onboarding'],
      steps: [step('Confirm the email address from the inbox', 'The account status becomes active')],
    }),
    head: caseData(14, {
      title: 'Account status changes when email is confirmed',
      status: 'active',
      priority: 'P1',
      tags: ['account', 'onboarding'],
      steps: [step('Confirm the email address from the inbox', 'The account status becomes active')],
    }),
  },
  {
    kind: 'modified',
    file: 'account/priority-owner-update.testx.yaml',
    base: caseData(15, {
      title: 'Sensitive profile changes require re-authentication',
      status: 'active',
      priority: 'P3',
      tags: ['account', 'security'],
      steps: [step('Change the profile email address', 'A password confirmation dialog appears')],
    }),
    head: caseData(15, {
      title: 'Sensitive profile changes require re-authentication',
      status: 'active',
      priority: 'P1',
      owner: 'security.qa@example.com',
      tags: ['account', 'security'],
      steps: [step('Change the profile email address', 'A password confirmation dialog appears')],
    }),
  },
  {
    kind: 'modified',
    file: 'account/owner-unassigned.testx.yaml',
    base: caseData(16, {
      title: 'Support agent can view a masked account email',
      status: 'active',
      priority: 'P2',
      owner: 'support.lead@example.com',
      tags: ['account', 'support'],
      steps: [step('Open the account from the support console', 'The email address is masked except for its domain')],
    }),
    head: caseData(16, {
      title: 'Support agent can view a masked account email',
      status: 'active',
      priority: 'P2',
      tags: ['account', 'support'],
      steps: [step('Open the account from the support console', 'The email address is masked except for its domain')],
    }),
  },

  // --- modified: tags -----------------------------------------------------
  {
    kind: 'modified',
    file: 'catalog/filter-by-brand.testx.yaml',
    base: caseData(20, {
      title: 'Catalog filters products by brand',
      status: 'active',
      priority: 'P2',
      tags: ['catalog', 'search', 'smoke'],
      steps: [step('Select two brands in the filter panel', 'Only products from the selected brands are listed')],
    }),
    head: caseData(20, {
      title: 'Catalog filters products by brand',
      status: 'active',
      priority: 'P2',
      tags: ['catalog', 'regression', 'search'],
      steps: [step('Select two brands in the filter panel', 'Only products from the selected brands are listed')],
    }),
  },
  {
    kind: 'modified',
    file: 'catalog/search-autocomplete.testx.yaml',
    base: caseData(21, {
      title: 'Search suggestions appear while typing a brand name',
      status: 'active',
      priority: 'P2',
      tags: ['autocomplete', 'catalog', 'search'],
      steps: [step('Type the first three letters of a brand', 'Up to five matching brand suggestions appear')],
    }),
    head: caseData(21, {
      title: 'Search suggestions appear while typing a brand name',
      status: 'active',
      priority: 'P2',
      steps: [step('Type the first three letters of a brand', 'Up to five matching brand suggestions appear')],
    }),
  },
  {
    kind: 'modified',
    file: 'catalog/compare-products.testx.yaml',
    base: caseData(22, {
      title: 'Comparing two products highlights differing attributes',
      status: 'active',
      priority: 'P3',
      steps: [step('Select two products and open Compare', 'Rows whose values differ are highlighted')],
    }),
    head: caseData(22, {
      title: 'Comparing two products highlights differing attributes',
      status: 'active',
      priority: 'P3',
      tags: ['catalog', 'compare', 'search'],
      steps: [step('Select two products and open Compare', 'Rows whose values differ are highlighted')],
    }),
  },

  // --- modified: preconditions -------------------------------------------
  {
    kind: 'modified',
    file: 'checkout/cart-total.testx.yaml',
    base: caseData(30, {
      title: 'Cart subtotal updates when item quantity changes',
      status: 'active',
      priority: 'P1',
      tags: ['cart', 'checkout'],
      preconditions: ['The shopper is signed in', 'The cart contains one item', 'Shipping is calculated by weight'],
      steps: [step('Increase the item quantity from 1 to 2', 'The subtotal doubles and the badge shows 2')],
    }),
    head: caseData(30, {
      title: 'Cart subtotal updates when item quantity changes',
      status: 'active',
      priority: 'P1',
      tags: ['cart', 'checkout'],
      preconditions: ['The shopper is signed in', 'The cart contains two items', 'Shipping is calculated by weight'],
      steps: [step('Increase the item quantity from 1 to 2', 'The subtotal doubles and the badge shows 2')],
    }),
  },
  {
    kind: 'modified',
    file: 'checkout/cart-coupon.testx.yaml',
    base: caseData(31, {
      title: 'Applying a coupon adds a discount line to the cart',
      status: 'active',
      priority: 'P2',
      tags: ['cart', 'checkout', 'coupon'],
      steps: [step('Enter coupon code SAVE10 and apply it', 'A discount line for 10 percent appears')],
    }),
    head: caseData(31, {
      title: 'Applying a coupon adds a discount line to the cart',
      status: 'active',
      priority: 'P2',
      tags: ['cart', 'checkout', 'coupon'],
      preconditions: ['The cart contains an eligible item', 'The shopper has an active coupon'],
      steps: [step('Enter coupon code SAVE10 and apply it', 'A discount line for 10 percent appears')],
    }),
  },
  {
    kind: 'modified',
    file: 'checkout/cart-gift-wrap.testx.yaml',
    base: caseData(32, {
      title: 'Gift wrap option is offered for eligible cart items',
      status: 'active',
      priority: 'P2',
      tags: ['cart', 'checkout', 'gift'],
      preconditions: ['The cart contains a gift-eligible item', 'Gift wrap is enabled for the store'],
      steps: [step('Open the cart options', 'A gift wrap checkbox is displayed')],
    }),
    head: caseData(32, {
      title: 'Gift wrap option is offered for eligible cart items',
      status: 'active',
      priority: 'P2',
      tags: ['cart', 'checkout', 'gift'],
      steps: [step('Open the cart options', 'A gift wrap checkbox is displayed')],
    }),
  },
  {
    kind: 'modified',
    file: 'checkout/cart-empty-preconditions.testx.yaml',
    base: caseData(33, {
      title: 'Empty cart shows the continue shopping action',
      status: 'active',
      priority: 'P2',
      tags: ['cart', 'checkout'],
      preconditions: ['The cart contains one item'],
      steps: [step('Remove the last item from the cart', 'The empty state shows a Continue shopping button')],
    }),
    head: caseData(33, {
      title: 'Empty cart shows the continue shopping action',
      status: 'active',
      priority: 'P2',
      tags: ['cart', 'checkout'],
      preconditions: [],
      steps: [step('Remove the last item from the cart', 'The empty state shows a Continue shopping button')],
    }),
  },
  {
    kind: 'modified',
    file: 'checkout/cart-shared-state.testx.yaml',
    base: caseData(34, {
      title: 'Cart state is shared across browser tabs',
      status: 'active',
      priority: 'P2',
      tags: ['cart', 'checkout', 'sync'],
      preconditions: ['The cart is empty', 'The catalog contains sku-1001', 'The shopper is signed in'],
      steps: [step('Add sku-1001 in the first tab', 'The second tab shows the item within 5 seconds')],
    }),
    head: caseData(34, {
      title: 'Cart state is shared across browser tabs',
      status: 'active',
      priority: 'P2',
      tags: ['cart', 'checkout', 'sync'],
      preconditions: ['The shopper is signed in', 'The cart is empty', 'The catalog contains sku-1001'],
      steps: [step('Add sku-1001 in the first tab', 'The second tab shows the item within 5 seconds')],
    }),
  },

  // --- modified: steps ----------------------------------------------------
  {
    kind: 'modified',
    file: 'orders/create-order.testx.yaml',
    base: caseData(40, {
      title: 'Creating an order requires a shipping address',
      status: 'active',
      priority: 'P1',
      tags: ['order'],
      steps: [
        step('Open the checkout page', 'The checkout form is displayed'),
        step('Fill in the shipping address', 'The shipping options are loaded', 'Use the address saved in the profile'),
        step('Submit the order', 'The order confirmation page appears'),
      ],
    }),
    head: caseData(40, {
      title: 'Creating an order requires a shipping address',
      status: 'active',
      priority: 'P1',
      tags: ['order'],
      steps: [
        step('Open the checkout page', 'The checkout form is displayed'),
        step(
          'Fill in the billing and shipping address',
          'The shipping options are loaded',
          'Use the address saved in the profile',
        ),
        step('Submit the order', 'The order confirmation page appears'),
      ],
    }),
  },
  {
    kind: 'modified',
    file: 'orders/cancel-order.testx.yaml',
    base: caseData(41, {
      title: 'Cancelling a paid order schedules a refund',
      status: 'active',
      priority: 'P1',
      tags: ['order', 'refund'],
      steps: [
        step('Open a paid order that has not shipped', 'A Cancel order button is available'),
        step(
          'Confirm the cancellation in the dialog',
          'The order status becomes cancelled and the refund is scheduled',
        ),
      ],
    }),
    head: caseData(41, {
      title: 'Cancelling a paid order schedules a refund',
      status: 'active',
      priority: 'P1',
      tags: ['order', 'refund'],
      steps: [
        step('Open a paid order that has not shipped', 'A Cancel order button is available'),
        step(
          'Confirm the cancellation in the dialog',
          'The order status becomes cancelled and the refund is issued immediately',
        ),
      ],
    }),
  },
  {
    kind: 'modified',
    file: 'orders/refund-order.testx.yaml',
    base: caseData(42, {
      title: 'Refund flow records the refund amount and note',
      status: 'active',
      priority: 'P1',
      tags: ['order', 'refund'],
      steps: [
        step('Open the order and select Refund', 'A refund dialog asks for the amount'),
        step(
          'Enter the full order amount',
          'The refund total equals the paid total',
          'Partial refunds are covered by the next step',
        ),
        step('Confirm the refund', 'The order status becomes refunded', 'Notify the customer'),
      ],
    }),
    head: caseData(42, {
      title: 'Refund flow records the refund amount and note',
      status: 'active',
      priority: 'P1',
      tags: ['order', 'refund'],
      steps: [
        step(
          'Open the order and select Refund',
          'A refund dialog asks for the amount',
          'Only delivered orders can be refunded',
        ),
        step('Enter the full order amount', 'The refund total equals the paid total'),
        step('Confirm the refund', 'The order status becomes refunded', 'Send the notification asynchronously'),
      ],
    }),
  },
  {
    kind: 'modified',
    file: 'orders/ship-order.testx.yaml',
    base: caseData(43, {
      title: 'Shipping an order requires a tracking number',
      status: 'active',
      priority: 'P1',
      tags: ['fulfillment', 'order'],
      steps: [
        step('Open the fulfillment queue', 'The pending order is listed'),
        step('Mark the order as shipped', 'The tracking number field becomes required'),
        step('Enter the tracking number', 'The order status becomes shipped'),
      ],
    }),
    head: caseData(43, {
      title: 'Shipping an order requires a tracking number',
      status: 'active',
      priority: 'P1',
      tags: ['fulfillment', 'order'],
      steps: [
        step('Open the fulfillment queue', 'The pending order is listed'),
        step('Mark the order as shipped'),
        step('Enter the tracking number', 'The order status becomes shipped'),
      ],
    }),
  },
  {
    kind: 'modified',
    file: 'orders/track-order.testx.yaml',
    base: caseData(44, {
      title: 'Order tracking shows the latest carrier event',
      status: 'active',
      priority: 'P2',
      tags: ['order', 'tracking'],
      steps: [
        step(
          'Open the order tracking page',
          'The latest shipment status is shown',
          'Carrier events refresh every minute',
        ),
        step('Copy the tracking number'),
        step('Open the carrier website', 'The tracking page opens with the copied number'),
      ],
    }),
    head: caseData(44, {
      title: 'Order tracking shows the latest carrier event',
      status: 'active',
      priority: 'P2',
      tags: ['order', 'tracking'],
      steps: [
        step(
          'Open the shipment tracking panel',
          'The latest shipment status and ETA are shown',
          'Carrier events refresh every 30 seconds',
        ),
        step('Copy the tracking number', 'The tracking page opens with the copied number'),
        step('Open the carrier website', 'The tracking page opens with the copied number'),
      ],
    }),
  },
  {
    kind: 'modified',
    file: 'orders/archive-order.testx.yaml',
    base: caseData(45, {
      title: 'Archived orders are removed from the active list',
      status: 'active',
      priority: 'P2',
      tags: ['order'],
      steps: [
        step('Open a completed order', 'The order actions menu is available'),
        step('Choose Archive', 'The order disappears from the active list'),
      ],
    }),
    head: caseData(45, {
      title: 'Archived orders are removed from the active list',
      status: 'active',
      priority: 'P2',
      tags: ['order'],
      steps: [
        step('Open a completed order', 'The order actions menu is available'),
        step('Confirm the archive action', 'A confirmation banner is shown'),
        step('Choose Archive', 'The order disappears from the active list'),
        step('Open the archived orders filter', 'The archived order is listed with a restore action'),
      ],
    }),
  },
  {
    kind: 'modified',
    file: 'orders/split-shipment.testx.yaml',
    base: caseData(46, {
      title: 'Splitting a shipment creates one parcel per item',
      status: 'active',
      priority: 'P2',
      tags: ['fulfillment', 'order'],
      steps: [
        step('Open a multi-item order', 'Both items are listed'),
        step('Split the shipment', 'Each item is assigned its own shipment'),
        step('Confirm the split', 'Two shipments are created'),
      ],
    }),
    head: caseData(46, {
      title: 'Splitting a shipment creates one parcel per item',
      status: 'active',
      priority: 'P2',
      tags: ['fulfillment', 'order'],
      steps: [
        step('Open a multi-item order', 'Both items are listed'),
        step('Confirm the split', 'Two shipments are created'),
      ],
    }),
  },
  {
    kind: 'modified',
    file: 'orders/reorder-steps.testx.yaml',
    base: caseData(47, {
      title: 'Coupon can be applied before or after opening checkout',
      status: 'active',
      priority: 'P2',
      tags: ['checkout', 'order'],
      steps: [
        step('Open the cart', 'The cart lists one item'),
        step('Apply a coupon', 'The discount line appears'),
        step('Proceed to checkout', 'The summary shows the discounted total'),
      ],
    }),
    head: caseData(47, {
      title: 'Coupon can be applied before or after opening checkout',
      status: 'active',
      priority: 'P2',
      tags: ['checkout', 'order'],
      steps: [
        step('Proceed to checkout', 'The summary shows the discounted total'),
        step('Open the cart', 'The cart lists one item'),
        step('Apply a coupon', 'The discount line appears'),
      ],
    }),
  },
  {
    kind: 'modified',
    file: 'orders/combined-step-edits.testx.yaml',
    base: caseData(48, {
      title: 'Checkout summary recalculates tax after coupon changes',
      status: 'active',
      priority: 'P2',
      tags: ['checkout', 'order'],
      steps: [
        step('Open the cart', 'The cart lists one item'),
        step('Apply a coupon', 'The discount line appears'),
        step('Proceed to checkout', 'The summary shows the original total'),
      ],
    }),
    head: caseData(48, {
      title: 'Checkout summary recalculates tax after coupon changes',
      status: 'active',
      priority: 'P2',
      tags: ['checkout', 'order'],
      steps: [
        step('Open the cart', 'The cart lists one item'),
        step('Apply a coupon', 'The discount line appears and the tax is recalculated'),
        step('Proceed to checkout', 'The summary shows the original total'),
        step('Submit the order', 'The confirmation page appears'),
      ],
    }),
  },

  // --- modified: meta -----------------------------------------------------
  {
    kind: 'modified',
    file: 'reports/sales-dashboard.testx.yaml',
    base: caseData(50, {
      title: 'Sales dashboard shows revenue by region',
      status: 'active',
      priority: 'P1',
      tags: ['reports', 'sales'],
      description: 'Verifies the regional revenue totals.',
      steps: [step('Open the sales dashboard for this quarter', 'Revenue totals are grouped by region')],
    }),
    head: caseData(50, {
      title: 'Sales dashboard shows revenue by region',
      status: 'active',
      priority: 'P1',
      tags: ['reports', 'sales'],
      description: 'Verifies the regional revenue totals.',
      steps: [step('Open the sales dashboard for this quarter', 'Revenue totals are grouped by region')],
      meta: {
        version: '1.2',
        risk: 'medium',
        platform: ['web'],
        audit: {
          dashboard: 'sales',
          refresh: { intervalSeconds: 60, enabled: true },
          regions: ['emea', 'apac'],
        },
      },
    }),
  },
  {
    kind: 'modified',
    file: 'reports/inventory-report.testx.yaml',
    base: caseData(51, {
      title: 'Inventory report lists stock by warehouse',
      status: 'active',
      priority: 'P2',
      tags: ['inventory', 'reports'],
      steps: [step('Open the inventory report', 'Each warehouse is listed with its stock level')],
      meta: {
        requirement: 'RPT-88',
        risk: 'high',
        platform: ['web', 'api'],
        'test-data': [{ fixture: 'warehouse-snapshot', seeded: true }],
      },
    }),
    head: caseData(51, {
      title: 'Inventory report lists stock by warehouse',
      status: 'active',
      priority: 'P2',
      tags: ['inventory', 'reports'],
      steps: [step('Open the inventory report', 'Each warehouse is listed with its stock level')],
    }),
  },
  {
    kind: 'modified',
    file: 'reports/export-report.testx.yaml',
    base: caseData(52, {
      title: 'Scheduled report export delivers a CSV file',
      status: 'active',
      priority: 'P2',
      tags: ['reports', 'export'],
      steps: [step('Schedule a weekly export', 'A CSV file is delivered to the configured mailbox')],
      meta: {
        version: '2.0',
        risk: 'low',
        jira: { key: 'RPT-120', type: 'story' },
        audit: {
          enabled: false,
          'retention-days': 30,
          tags: ['csv', 'scheduled'],
          nested: { owner: 'data.qa@example.com' },
          note: 'Manual export only',
        },
      },
    }),
    head: caseData(52, {
      title: 'Scheduled report export delivers a CSV file',
      status: 'active',
      priority: 'P2',
      tags: ['reports', 'export'],
      steps: [step('Schedule a weekly export', 'A CSV file is delivered to the configured mailbox')],
      meta: {
        version: '2.1',
        risk: 'high',
        jira: { key: 'RPT-120', type: 'bug', labels: ['export', 'regression'] },
        platform: ['web', 'api'],
        audit: {
          enabled: true,
          'retention-days': 90,
          tags: ['csv', 'scheduled', 'async'],
          nested: { owner: 'reporting.qa@example.com', mode: 'scheduled' },
          note: 'Scheduled export runs nightly\nFailures page the reporting team',
        },
      },
    }),
  },

  // --- modified: everything at once --------------------------------------
  {
    kind: 'modified',
    file: 'checkout/order-summary.testx.yaml',
    base: caseData(60, {
      title: 'Order summary shows item count and grand total',
      status: 'draft',
      priority: 'P2',
      tags: ['checkout', 'legacy', 'order'],
      description: 'Verifies the order summary block before the pricing refresh.',
      preconditions: ['Cart has two items', 'Shipping address is set', 'Guest coupon is inactive'],
      steps: [
        step('Open the cart', 'The cart lists two items'),
        step('Proceed to checkout', 'The summary shows a subtotal and shipping line'),
        step('Apply a loyalty coupon', 'The grand total decreases by 10 percent'),
        step('Refresh the checkout page', 'The summary is unchanged'),
      ],
      meta: {
        version: '1.0',
        risk: 'low',
        jira: { key: 'CHK-100', type: 'story' },
      },
    }),
    head: caseData(60, {
      title: 'Order summary shows item count, tax line, and grand total',
      status: 'active',
      priority: 'P0',
      owner: 'checkout.qa@example.com',
      tags: ['checkout', 'order', 'regression'],
      description:
        'Verifies the order summary block after the pricing refresh.\nIncludes subtotal, shipping, tax, and grand total.',
      preconditions: ['Cart has two items', 'Shipping address is set', 'Loyalty coupon is active'],
      steps: [
        step('Open the cart', 'The cart lists two items'),
        step('Proceed to checkout', 'The summary shows a subtotal, shipping line, and tax line'),
        step('Apply a loyalty coupon', 'The grand total decreases by 10 percent'),
        step('Refresh the checkout page', 'The summary is unchanged'),
        step('Open the order confirmation', 'The summary is included in the confirmation email'),
      ],
      meta: {
        version: '1.1',
        risk: 'high',
        jira: { key: 'CHK-100', type: 'bug', labels: ['checkout', 'order'] },
        automation: { status: 'automated', script: 'tests/checkout/order-summary.spec.ts', ci: true },
      },
    }),
  },

  // --- modified: layout and content stress -------------------------------
  {
    kind: 'modified',
    file: 'stress/long-content.testx.yaml',
    base: caseData(70, {
      title: longTitleBase,
      status: 'active',
      priority: 'P2',
      tags: ['stress', 'layout'],
      description:
        'Verifies that the checkout summary stays readable and consistent for carts that mix taxable and exempt items. Reference table: https://example.com/docs/checkout/order-summary#totals-and-taxes-for-mixed-carts',
      steps: [
        step(
          'Add two taxable items and one exempt item to the cart, then open the checkout page',
          'The summary lists every line item with its tax treatment and the grand total equals the rounded sum of subtotal, shipping, and tax',
        ),
        step(
          'Change the quantity of the exempt item from one to three',
          'The subtotal and the grand total are recalculated without changing the shipping line',
        ),
      ],
    }),
    head: caseData(70, {
      title: longTitleHead,
      status: 'active',
      priority: 'P2',
      tags: ['stress', 'layout'],
      description:
        'Verifies that the checkout summary stays readable and consistent for carts that mix taxable and exempt items, including discounts and rounded currency totals. Reference table: https://example.com/docs/checkout/order-summary#totals-taxes-discounts-and-rounding',
      steps: [
        step(
          'Add two taxable items and one exempt item to the cart, then open the checkout page',
          'The summary lists every line item with its tax treatment, discount, and the grand total equals the rounded sum of subtotal, shipping, tax, and savings',
        ),
        step(
          'Change the quantity of the exempt item from one to three',
          'The subtotal and the grand total are recalculated without changing the shipping line',
        ),
      ],
    }),
  },
  {
    kind: 'modified',
    file: 'stress/many-steps.testx.yaml',
    base: caseData(71, {
      title: 'Long order workflow keeps every step visible',
      status: 'active',
      priority: 'P2',
      tags: ['stress', 'steps'],
      description: 'A long sequence that stresses scrolling and step badges in the diff view.',
      steps: manyBaseSteps,
    }),
    head: caseData(71, {
      title: 'Long order workflow keeps every step visible',
      status: 'active',
      priority: 'P2',
      tags: ['stress', 'steps'],
      description: 'A long sequence that stresses scrolling and step badges in the diff view.',
      steps: manyHeadSteps,
    }),
  },
  {
    kind: 'modified',
    file: 'stress/many-tags-preconditions.testx.yaml',
    base: caseData(72, {
      title: 'Many tags and preconditions wrap without clipping',
      status: 'active',
      priority: 'P2',
      tags: manyBaseTags,
      preconditions: manyBasePreconditions,
      steps: [step('Inspect the tags and preconditions row', 'All tags and preconditions are visible')],
    }),
    head: caseData(72, {
      title: 'Many tags and preconditions wrap without clipping',
      status: 'active',
      priority: 'P2',
      tags: manyHeadTags,
      preconditions: manyHeadPreconditions,
      steps: [step('Inspect the tags and preconditions row', 'All tags and preconditions are visible')],
    }),
  },
  {
    kind: 'modified',
    file: 'stress/unicode-content.testx.yaml',
    base: caseData(73, {
      title: '订单取消后自动退款到原支付渠道',
      status: 'active',
      priority: 'P1',
      owner: 'cn.qa@example.com',
      tags: ['localization', 'refund', 'order'],
      description: '验证取消已支付订单后的订单状态、退款提示和账单记录。\n包含中文标点，例如“，”和“。”。',
      steps: [
        step('进入“我的订单”并打开订单详情', '订单状态显示“待发货”'),
        step('点击“取消订单”并确认', '页面提示“退款将在 1-3 个工作日内原路退回”', '取消后按钮置灰'),
      ],
      meta: {
        version: '3.1',
        risk: 'medium',
        jira: { key: 'ZH-42', type: 'bug', labels: ['order', 'refund'] },
        audit: { 'display-name': '订单中心', labels: ['退款', '原路退回'] },
      },
    }),
    head: caseData(73, {
      title: '订单取消后自动退款到原支付渠道并发送通知',
      status: 'active',
      priority: 'P1',
      owner: 'cn.qa@example.com',
      tags: ['localization', 'refund', 'order'],
      description: '验证取消已支付订单后的订单状态、退款提示、账单记录和站内信通知。\n包含中文标点，例如“，”和“。”。',
      steps: [
        step('进入“我的订单”并打开订单详情', '订单状态显示“待发货”'),
        step(
          '点击“取消订单”并确认',
          '页面提示“退款已提交，将在 1-3 个工作日内原路退回”',
          '取消后按钮置灰，并发送站内信通知',
        ),
      ],
      meta: {
        version: '3.1',
        risk: 'medium',
        jira: { key: 'ZH-42', type: 'bug', labels: ['order', 'refund'] },
        audit: { 'display-name': '订单中心', labels: ['退款', '原路退回', '通知'] },
      },
    }),
  },
  {
    kind: 'modified',
    file: 'stress/multiline-and-special-chars.testx.yaml',
    base: caseData(74, {
      title: 'Checkout accepts "quoted" titles: **bold**, #hash, and | pipes',
      status: 'active',
      priority: 'P2',
      tags: ['stress', 'yaml'],
      description:
        'Supports *emphasis*, `code`, and lists:\n- first item\n- second item\nSee "spec: section 2" for details.',
      steps: [
        step(
          'Open the **order** page and paste:\n  - order id: `ORD-1001`\n  - coupon: "SAVE:10"',
          'The summary shows:\n- subtotal: 100.00\n- discount: 10.00\n# note: 90.00',
          'Check that YAML special characters like * # : - stay literal',
        ),
        step(
          'Apply the code `SAVE:20` and compare totals',
          'The new discount is { "amount": 20.00 } and the total is 80.00',
        ),
      ],
    }),
    head: caseData(74, {
      title: 'Checkout accepts "quoted" titles: **bold**, #hash, and | pipes',
      status: 'active',
      priority: 'P2',
      tags: ['stress', 'yaml'],
      description:
        'Supports *emphasis*, `code`, and lists:\n- first item\n- second item\nSee "spec: section 3" for details.',
      steps: [
        step(
          'Open the **order** page and paste:\n  - order id: `ORD-1002`\n  - coupon: "SAVE:20"',
          'The summary shows:\n- subtotal: 120.00\n- discount: 20.00\n# note: 100.00',
          'Check that YAML special characters like * # : - - | > stay literal',
        ),
        step(
          'Apply the code `SAVE:20` and compare totals',
          'The new discount is { "amount": 20.00, "currency": "USD" } and the total is 100.00',
        ),
      ],
    }),
  },

  // --- moved across files (matched by id) --------------------------------
  {
    kind: 'modified',
    file: 'moved/contact-details.testx.yaml',
    baseFile: 'account/contact-details.testx.yaml',
    base: caseData(80, {
      title: 'Contact details can be updated from the profile page',
      status: 'active',
      priority: 'P2',
      owner: 'profile.qa@example.com',
      tags: ['account', 'contact', 'profile'],
      description: 'Covers editing the contact email and phone number.',
      preconditions: ['The shopper is signed in'],
      steps: [
        step(
          'Open the profile page and update the contact email to qa@example.com',
          'The profile page shows the new contact email',
        ),
      ],
      meta: { requirement: 'ACC-201', risk: 'low' },
    }),
    head: caseData(80, {
      title: 'Contact details can be updated from the profile page',
      status: 'active',
      priority: 'P2',
      owner: 'profile.qa@example.com',
      tags: ['account', 'contact', 'profile'],
      description: 'Covers editing the contact email and phone number.',
      preconditions: ['The shopper is signed in'],
      steps: [
        step(
          'Open the profile page and update the contact email to qa@example.com',
          'The profile page shows the new contact email',
        ),
      ],
      meta: { requirement: 'ACC-201', risk: 'low' },
    }),
  },
  {
    kind: 'modified',
    file: 'orders/shipping-address.testx.yaml',
    baseFile: 'account/shipping-address.testx.yaml',
    base: caseData(81, {
      title: 'Shipping address can be edited before payment',
      status: 'active',
      priority: 'P1',
      tags: ['account', 'address', 'checkout'],
      steps: [
        step('Open the address book', 'The default shipping address is highlighted'),
        step('Edit the street line', 'The updated address is saved'),
      ],
    }),
    head: caseData(81, {
      title: 'Shipping address can be edited before order submission',
      status: 'active',
      priority: 'P1',
      tags: ['account', 'address', 'checkout'],
      steps: [
        step('Open the address book', 'The default shipping address is highlighted'),
        step('Edit the street line', 'The updated address is saved'),
        step('Return to checkout', 'The order summary shows the updated address'),
      ],
    }),
  },

  // --- unchanged baseline (must not appear in any diff) -------------------
  {
    kind: 'unchanged',
    file: 'unchanged/stable-checkout-flow.testx.yaml',
    base: caseData(90, {
      title: 'Stable checkout flow remains unchanged across this fixture',
      status: 'active',
      priority: 'P1',
      tags: ['checkout', 'stable'],
      description: 'Excluded from every diff range on purpose.',
      steps: [
        step('Open the cart with one item', 'The checkout button is enabled'),
        step('Proceed to checkout', 'The summary is displayed'),
      ],
    }),
  },
  {
    kind: 'unchanged',
    file: 'account/stable-profile-menu.testx.yaml',
    base: caseData(91, {
      title: 'Profile menu remains unchanged across this fixture',
      status: 'active',
      priority: 'P2',
      tags: ['account', 'stable'],
      steps: [step('Open the profile menu', 'Settings and Sign out entries are listed')],
    }),
  },

  // --- modified root-level file (no directory) ----------------------------
  {
    kind: 'modified',
    file: 'root-health-check.testx.yaml',
    base: caseData(95, {
      title: 'Health check endpoint reports service readiness',
      status: 'active',
      priority: 'P1',
      tags: ['api', 'health'],
      steps: [step('Send GET /health', 'The response is 200 with status ready')],
    }),
    head: caseData(95, {
      title: 'Health check endpoint reports service readiness and uptime',
      status: 'active',
      priority: 'P1',
      tags: ['api', 'health'],
      steps: [step('Send GET /health', 'The response is 200 with status ready')],
    }),
  },
];

// ---------------------------------------------------------------------------
// Build the fixture repository
// ---------------------------------------------------------------------------

rmSync(repoDir, { recursive: true, force: true });
mkdirSync(repoDir, { recursive: true });

git('init', '-b', 'main');
git('config', 'user.name', 'TestX Fixture');
git('config', 'user.email', 'fixture@example.com');

writeMetadata();

for (const scenario of scenarios) {
  if (scenario.kind === 'unchanged') {
    writeCase(scenario.file, scenario.base);
    continue;
  }
  if (scenario.base !== undefined) {
    writeCase(scenario.baseFile ?? scenario.file, scenario.base);
  }
}

formatRepo();
git('add', '-A');
git('commit', '-m', 'base: canonical fixture cases');
git('tag', 'base');

// Semantic changes: added, removed, modified (everything except format-only rewrites).
for (const scenario of scenarios) {
  if (scenario.kind === 'formatOnly' || scenario.kind === 'unchanged') continue;
  const basePath = scenario.baseFile ?? scenario.file;
  if (scenario.kind === 'removed') {
    removeFile(basePath);
    continue;
  }
  if (scenario.kind === 'added' || scenario.kind === 'modified') {
    if (scenario.baseFile !== undefined) removeFile(scenario.baseFile);
    writeCase(scenario.file, scenario.head);
  }
}

formatRepo();
git('add', '-A');
git('commit', '-m', 'semantic: added, removed, and modified cases per equivalence class');
git('tag', 'semantic');

// Format-only rewrites: same parsed data, different raw source.
for (const scenario of scenarios) {
  if (scenario.kind !== 'formatOnly') continue;
  writeText(scenario.file, scenario.rawHead);
}

git('add', '-A');
git('commit', '-m', 'format: formatting-only source rewrites');
git('tag', 'format');

console.log(`Fixture repository ready at ${repoDir}`);
console.log('Tags: base, semantic, format');
