#!/usr/bin/env node
/**
 * Captures annotated screenshots and DOM facts of every changed case in the
 * diff fixture repository, together with the matching `/api/diff` payloads.
 *
 * Starts the product's testxify server for the fixture root (or uses --url),
 * drives a dedicated headless browser session through `agent-browser`, and
 * writes `shots/*.png` plus `data.json` into the evidence output directory.
 * `check.mjs` consumes `data.json` to compare the semantic diff data with the
 * rendered diff review UI.
 *
 * Usage:
 *   node uat/scripts/diff-review/capture.mjs \
 *     --root=<fixture-repo-dir> --out=<evidence-dir> [--project=<product-root>] \
 *     [--range=base..format] [--width=1440] [--session=<name>]
 *
 * Requires `agent-browser` on PATH for screenshots and DOM extraction.
 */

import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parseArgs } from 'node:util';
import { startFixtureServer } from './fixture-server.mjs';

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));

const PRESET_RANGES = ['base..format', 'base..semantic', 'semantic..format', 'format..format'];

const GROUPS = [
  {
    id: 'kinds',
    title: 'Top-level change kinds',
    description: 'Whole-card rendering for added, removed, and format-only cases.',
  },
  {
    id: 'fields',
    title: 'Header and scalar metadata fields',
    description: 'Single and combined title, description, status, priority, and owner changes.',
  },
  {
    id: 'tags',
    title: 'Tags',
    description: 'Tag additions, removals, and tags added where none existed.',
  },
  {
    id: 'pre',
    title: 'Preconditions',
    description: 'List diff, added/removed field fallback, emptied list, and reorder-only changes.',
  },
  {
    id: 'steps',
    title: 'Steps',
    description: 'Step action/expect/note edits, added/removed/reordered steps, and combined edits.',
  },
  {
    id: 'meta',
    title: 'Meta, combined changes, and moves',
    description: 'Meta added/removed/deep changes, all-field combination, cross-directory moves, and root cases.',
  },
  {
    id: 'stress',
    title: 'Layout and content stress',
    description: 'Long text, long URLs, many steps/tags/preconditions, CJK content, and multiline special characters.',
  },
];

const CASES = [
  // kinds
  {
    group: 'kinds',
    file: 'inventory/stock-threshold-alert.testx.yaml',
    note: 'Added: required fields only (minimal case)',
  },
  {
    group: 'kinds',
    file: 'inventory/restock-request-approval.testx.yaml',
    note: 'Added: full surface with multiple steps and nested meta',
  },
  {
    group: 'kinds',
    file: 'localization/order-cancel-confirm.testx.yaml',
    note: 'Added: Chinese title, description, steps, and meta',
  },
  {
    group: 'kinds',
    file: 'legacy/promo-code-stacking.testx.yaml',
    note: 'Removed: rich case (rendered from base data)',
  },
  { group: 'kinds', file: 'legacy/promo-code-expiry.testx.yaml', note: 'Removed: minimal case' },
  {
    group: 'kinds',
    file: 'account/email-verification.testx.yaml',
    note: 'Format-only: key/tag order, quotes, comment',
  },
  { group: 'kinds', file: 'account/session-expiry.testx.yaml', note: 'Format-only: whitespace and step key order' },
  { group: 'kinds', file: 'account/password-strength.testx.yaml', note: 'Format-only: tag order and quotes' },

  // fields
  { group: 'fields', file: 'account/profile-display-name.testx.yaml', note: 'Title changed only' },
  { group: 'fields', file: 'account/profile-bio.testx.yaml', note: 'Description changed (multiline old/new)' },
  { group: 'fields', file: 'account/profile-pronouns.testx.yaml', note: 'Description added (no base description)' },
  {
    group: 'fields',
    file: 'account/profile-legacy-field.testx.yaml',
    note: 'Description removed (no head description)',
  },
  { group: 'fields', file: 'account/lifecycle-status.testx.yaml', note: 'Status changed draft -> active' },
  { group: 'fields', file: 'account/priority-owner-update.testx.yaml', note: 'Priority changed and owner added' },
  { group: 'fields', file: 'account/owner-unassigned.testx.yaml', note: 'Owner removed' },

  // tags
  { group: 'tags', file: 'catalog/filter-by-brand.testx.yaml', note: 'Tags added and removed (+regression -smoke)' },
  { group: 'tags', file: 'catalog/search-autocomplete.testx.yaml', note: 'All tags removed (head has no tags)' },
  { group: 'tags', file: 'catalog/compare-products.testx.yaml', note: 'All tags added (base has no tags)' },

  // preconditions
  { group: 'pre', file: 'checkout/cart-total.testx.yaml', note: 'Precondition item added and removed' },
  {
    group: 'pre',
    file: 'checkout/cart-coupon.testx.yaml',
    note: 'Preconditions field added (fallback to other changes)',
  },
  {
    group: 'pre',
    file: 'checkout/cart-gift-wrap.testx.yaml',
    note: 'Preconditions field removed (fallback to other changes)',
  },
  { group: 'pre', file: 'checkout/cart-empty-preconditions.testx.yaml', note: 'Preconditions emptied to []' },
  { group: 'pre', file: 'checkout/cart-shared-state.testx.yaml', note: 'Preconditions reordered' },

  // steps
  { group: 'steps', file: 'orders/create-order.testx.yaml', note: 'Step action modified' },
  { group: 'steps', file: 'orders/cancel-order.testx.yaml', note: 'Step expect modified' },
  { group: 'steps', file: 'orders/refund-order.testx.yaml', note: 'Step note added, removed, and modified' },
  { group: 'steps', file: 'orders/ship-order.testx.yaml', note: 'Step expect removed' },
  { group: 'steps', file: 'orders/track-order.testx.yaml', note: 'All step fields modified plus expect added' },
  { group: 'steps', file: 'orders/archive-order.testx.yaml', note: 'Steps added in the middle and at the end' },
  { group: 'steps', file: 'orders/split-shipment.testx.yaml', note: 'Step removed in the middle' },
  { group: 'steps', file: 'orders/reorder-steps.testx.yaml', note: 'Steps reordered only (moved badge)' },
  { group: 'steps', file: 'orders/combined-step-edits.testx.yaml', note: 'Combined step modified and added' },

  // meta / combined / moved / root
  { group: 'meta', file: 'reports/sales-dashboard.testx.yaml', note: 'Meta added where none existed' },
  { group: 'meta', file: 'reports/inventory-report.testx.yaml', note: 'Meta removed entirely' },
  {
    group: 'meta',
    file: 'reports/export-report.testx.yaml',
    note: 'Meta deep change (scalars, arrays, nested objects, multiline)',
  },
  {
    group: 'meta',
    file: 'checkout/order-summary.testx.yaml',
    note: 'Every change type in one case (title, description, status, priority, owner, tags, preconditions, steps, meta)',
  },
  { group: 'meta', file: 'moved/contact-details.testx.yaml', note: 'Pure cross-directory move (fromFile only)' },
  { group: 'meta', file: 'orders/shipping-address.testx.yaml', note: 'Move plus title change and added step' },
  { group: 'meta', file: 'root-health-check.testx.yaml', note: 'Root-level case title change' },

  // stress
  { group: 'stress', file: 'stress/long-content.testx.yaml', note: 'Long title, long URL, long step text' },
  { group: 'stress', file: 'stress/many-steps.testx.yaml', note: '12 -> 13 steps with middle edits' },
  { group: 'stress', file: 'stress/many-tags-preconditions.testx.yaml', note: '13 tags and 10 preconditions' },
  { group: 'stress', file: 'stress/unicode-content.testx.yaml', note: 'Chinese title, description, steps, and meta' },
  {
    group: 'stress',
    file: 'stress/multiline-and-special-chars.testx.yaml',
    note: 'Multiline block scalars, Markdown, and YAML special characters',
  },
];

// Mark changed elements with red outlines and return the DOM facts used by check.mjs.
const CASE_SCRIPT = `(() => {
  const STYLE_ID = 'testx-redbox-style';
  let style = document.getElementById(STYLE_ID);
  if (!style) {
    style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = '.testx-redbox { outline: 3px solid #ff1744 !important; outline-offset: 2px !important; box-shadow: 0 0 0 5px rgba(255,23,68,.16) !important; border-radius: 4px !important; }';
    document.head.appendChild(style);
  }
  document.querySelectorAll('.testx-redbox').forEach((el) => el.classList.remove('testx-redbox'));
  const root = document.querySelector('.case-diff');
  if (!root) return { kind: null, boxes: [], dom: null, styling: null, layout: null, needed: 0 };

  const text = (el) => (el?.textContent ?? '').replace(/\\s+/g, ' ').trim();
  const raw = (el) => (el?.textContent ?? '');
  const all = (selector, scope = root) => [...scope.querySelectorAll(selector)];
  const hasLineThrough = (el) => {
    const computed = getComputedStyle(el);
    return computed.textDecorationLine.split(/\\s+/).includes('line-through') || computed.textDecoration.includes('line-through');
  };
  const kindFromClass = (el) => el.classList.contains('is-added')
    ? 'added'
    : el.classList.contains('is-removed')
      ? 'removed'
      : el.classList.contains('is-format')
        ? 'formatOnly'
        : 'modified';

  const kind = kindFromClass(root);
  const boxes = [];
  const mark = (el, label) => {
    if (!el || el.classList.contains('testx-redbox')) return;
    el.classList.add('testx-redbox');
    boxes.push(label);
  };

  // --- DOM facts ---------------------------------------------------------
  const badge = root.querySelector('.diff-kind-badge');
  const h2 = root.querySelector('.case-header h2');
  const oldTitles = h2 ? [...h2.querySelectorAll('.diff-old-line')].map((el) => raw(el).trim()) : [];
  const currentTitle = h2
    ? [...h2.childNodes]
        .filter((node) => !(node.nodeType === 1 && node.classList.contains('diff-old-line')))
        .map((node) => node.textContent ?? '')
        .join('')
        .trim()
    : '';
  const descriptionEl = root.querySelector('.case-description');
  const stackedDescription = root.querySelector('.case-description.diff-stacked-text');
  const description = stackedDescription
    ? {
        stacked: true,
        old: all('.diff-old-block .diff-block-text', stackedDescription).map((el) => raw(el)),
        new: all('.diff-new-block .diff-block-text', stackedDescription).map((el) => raw(el)),
      }
    : descriptionEl
      ? { stacked: false, plain: raw(descriptionEl) }
      : null;

  const headerMeta = root.querySelector('.case-header .case-meta');
  const statusEl = headerMeta
    ? [...headerMeta.children].find((el) => el.classList.contains('diff-inline') || el.classList.contains('case-status'))
    : null;
  const status = !statusEl
    ? null
    : statusEl.classList.contains('diff-inline')
      ? {
          changed: true,
          old: text(statusEl.querySelector('.case-status.is-old')) || text(statusEl.querySelector('.diff-del')),
          new: text(statusEl.querySelector('.case-status:not(.is-old)')) || text(statusEl.querySelector('.diff-ins')),
        }
      : { changed: false, value: text(statusEl) };

  const metaItems = {};
  for (const item of all('.case-meta .case-meta-item')) {
    const label = text(item.querySelector('.meta-label')).toLowerCase();
    const inline = item.querySelector('.diff-inline');
    metaItems[label] = inline
      ? { changed: true, old: text(inline.querySelector('.diff-del')), new: text(inline.querySelector('.diff-ins')) }
      : { changed: false, value: text(item.querySelector('.meta-value')) };
  }

  const facts = {};
  for (const fact of all('.case-header .case-fact')) {
    const label = text(fact.querySelector('dt')).toLowerCase();
    const dd = fact.querySelector('dd');
    if (label === 'tags') {
      facts.tags = all('.case-tag', dd).map((el) => ({
        value: text(el).replace(/^#/, ''),
        added: el.classList.contains('is-added'),
        removed: el.classList.contains('is-removed'),
      }));
    } else if (label === 'id') {
      const inline = fact.querySelector('.diff-inline');
      facts.id = inline
        ? { changed: true, old: text(inline.querySelector('.diff-del')), new: text(inline.querySelector('.diff-ins')) }
        : { changed: false, value: text(dd) };
    }
  }

  const tagEls = all('.case-tag');
  const tags = tagEls.map((el) => ({
    value: text(el).replace(/^#/, ''),
    added: el.classList.contains('is-added'),
    removed: el.classList.contains('is-removed'),
  }));

  const preconditionsList = root.querySelector('.preconditions');
  const preconditions = preconditionsList === null
    ? null
    : {
        diffList: preconditionsList.classList.contains('diff-list'),
        entries: all('li', preconditionsList).map((li) => ({
          op: li.classList.contains('is-added') ? 'added' : li.classList.contains('is-removed') ? 'removed' : 'unchanged',
          marker: text(li.querySelector('.diff-marker')),
          value: text(li.querySelector(':scope > span:not(.diff-marker)')) || text(li),
        })),
      };

  const steps = all('.steps .diff-step').map((li) => {
    const movedBadge = li.querySelector('.diff-badge.is-moved');
    const state = li.classList.contains('is-added')
      ? 'added'
      : li.classList.contains('is-removed')
        ? 'removed'
        : li.classList.contains('is-modified')
          ? 'modified'
          : movedBadge
            ? 'reordered'
            : 'unchanged';
    return {
      number: text(li.querySelector('.step-number')),
      state,
      badges: all('.diff-badge', li).map((el) => ({ text: text(el), className: el.className })),
      fields: all('.step-field', li).map((fieldEl) => ({
        label: text(fieldEl.querySelector('.step-field-label')),
        changed: fieldEl.classList.contains('is-changed'),
        value: raw(fieldEl.querySelector('.step-value')),
        old: all('.diff-old-block .diff-block-text', fieldEl).map((el) => raw(el)),
        new: all('.diff-new-block .diff-block-text', fieldEl).map((el) => raw(el)),
      })),
      value: raw(li.querySelector(':scope > .step-body > .step-value')),
    };
  });

  const metaJson = all('.meta-json').map((el) => {
    const code = el.querySelector('.meta-json-code');
    let parsed = null;
    let parseError = null;
    try {
      parsed = JSON.parse(code ? code.textContent : '');
    } catch (error) {
      parseError = String(error);
    }
    return {
      className: el.className,
      marker: text(el.querySelector('.diff-marker')),
      value: parsed,
      parseError,
    };
  });

  const otherFields = all('.detail-section .diff-field-row').map((row) => ({
    label: text(row.querySelector('.diff-field-label')),
    old: all('.diff-old-block .diff-block-text', row).map((el) => raw(el)),
    new: all('.diff-new-block .diff-block-text', row).map((el) => raw(el)),
  }));

  const dom = {
    kind,
    file: text(root.querySelector('.case-diff-file')),
    badge: badge ? { text: text(badge), className: badge.className } : null,
    movedFrom: text(root.querySelector('.moved-note')) || null,
    notes: all('.case-diff-note').map((el) => ({ text: text(el), className: el.className })),
    title: { oldLines: oldTitles, current: currentTitle },
    description,
    status,
    metaItems,
    facts,
    tags,
    preconditions,
    steps,
    metaJson,
    otherFields,
  };

  // --- Old-value styling and +/- markers ---------------------------------
  const oldSelectors = [
    '.diff-del',
    '.diff-old-line',
    '.diff-old-block .diff-block-text',
    '.case-status.is-old',
    '.case-tag.is-removed',
    '.diff-list-item.is-removed > span:not(.diff-marker)',
    '.diff-step.is-removed .step-value',
    '.meta-json.is-removed .meta-json-code',
    '.case-diff.is-removed .case-header h2',
    '.case-diff.is-removed .case-description',
    '.case-diff.is-removed .case-status',
    '.case-diff.is-removed .case-meta .meta-value',
    '.case-diff.is-removed .case-fact dd',
    '.case-diff.is-removed .preconditions li',
    '.case-diff.is-removed .step-value',
    '.case-diff.is-removed .meta-json-code',
  ];
  const oldEntries = new Map();
  for (const selector of oldSelectors) {
    for (const el of root.querySelectorAll(selector)) {
      const existing = oldEntries.get(el);
      if (existing) existing.selectors.push(selector);
      else
        oldEntries.set(el, {
          selectors: [selector],
          className: typeof el.className === 'string' ? el.className : '',
          text: text(el).slice(0, 80),
          lineThrough: hasLineThrough(el),
        });
    }
  }
  const oldValueElements = [...oldEntries.values()];
  const oldValueViolations = oldValueElements.filter((el) => !el.lineThrough);

  const markers = all('.diff-marker').map((el) => {
    const parent = el.parentElement;
    const parentClass = typeof parent?.className === 'string' ? parent.className : '';
    let expected = null;
    if (parent) {
      if (parent.classList.contains('diff-old-block') || parent.classList.contains('is-removed')) expected = '−';
      if (parent.classList.contains('diff-new-block') || parent.classList.contains('is-added')) expected = '+';
    }
    const actual = el.textContent ?? '';
    const lineThrough = hasLineThrough(el);
    return { actual, expected, parentClass, lineThrough, valid: expected !== null && actual === expected && !lineThrough };
  });

  const markerContainers = all(
    '.diff-old-block, .diff-new-block, .meta-json.is-removed, .meta-json.is-added, .diff-list-item.is-added, .diff-list-item.is-removed',
  ).map((el) => {
    const containerMarkers = all('.diff-marker', el);
    const expected = el.classList.contains('diff-old-block') || el.classList.contains('is-removed') ? '−' : '+';
    const markerTexts = containerMarkers.map((marker) => marker.textContent ?? '');
    return {
      className: el.className,
      expected,
      markers: markerTexts,
      valid: markerTexts.length === 1 && markerTexts[0] === expected,
    };
  });

  const styling = { oldValueElements, oldValueViolations, markers, markerContainers };

  // --- Red-box annotations for screenshots -------------------------------
  if (kind !== 'modified') {
    mark(
      root,
      kind === 'added' ? 'Whole added case card' : kind === 'removed' ? 'Whole removed case card' : 'Whole format-only case card',
    );
  } else {
    root.querySelectorAll('.moved-note').forEach((el) => mark(el, 'Moved-from note: ' + text(el)));
    if (h2 && h2.querySelector('.diff-old-line')) mark(h2, 'Title change (old + new)');
    const descriptionMark = root.querySelector('.case-header .diff-stacked-text');
    if (descriptionMark) mark(descriptionMark, 'Description change (old/new blocks)');
    root.querySelectorAll('.case-header .case-meta .diff-inline').forEach((el) => {
      const item = el.closest('.case-meta-item');
      if (item) mark(item, 'Header field change: ' + (text(item.querySelector('.meta-label')) || 'field'));
      else mark(el, 'Status change (old/new)');
    });
    root.querySelectorAll('.case-header .case-fact .diff-inline').forEach((el) => {
      mark(el.closest('.case-fact'), 'ID change');
    });
    root.querySelectorAll('.case-header .case-tag.is-added').forEach((el) => mark(el, 'Added tag: ' + text(el)));
    root.querySelectorAll('.case-header .case-tag.is-removed').forEach((el) => mark(el, 'Removed tag: ' + text(el)));
    root.querySelectorAll('.detail-section .diff-list-item.is-added').forEach((el) => mark(el, 'Added precondition: ' + text(el)));
    root.querySelectorAll('.detail-section .diff-list-item.is-removed').forEach((el) => mark(el, 'Removed precondition: ' + text(el)));
    root.querySelectorAll('.steps .diff-step').forEach((stepEl) => {
      const number = text(stepEl.querySelector('.step-number'));
      if (stepEl.classList.contains('is-added')) mark(stepEl, 'Added step ' + number);
      else if (stepEl.classList.contains('is-removed')) mark(stepEl, 'Removed step ' + number);
      else if (stepEl.classList.contains('is-modified')) {
        stepEl.querySelectorAll('.step-field.is-changed').forEach((fieldEl) => {
          const label = text(fieldEl.querySelector('.step-field-label')) || 'field';
          mark(fieldEl, 'Step ' + number + ' changed field: ' + label);
        });
      } else if (stepEl.querySelector('.diff-badge.is-moved')) {
        mark(stepEl, 'Reordered step ' + number + ' (' + text(stepEl.querySelector('.diff-badge.is-moved')) + ')');
      }
    });
    root.querySelectorAll('.detail-section .diff-field-row').forEach((el) => {
      const label = text(el.querySelector('.diff-field-label')) || 'field';
      mark(el, 'Fallback field row: ' + label);
    });
    root.querySelectorAll('.detail-section .diff-meta-stack .meta-json').forEach((el) => {
      mark(el, el.classList.contains('is-removed') ? 'Meta old-value JSON' : 'Meta new-value JSON');
    });
  }

  // --- Layout observations ------------------------------------------------
  const doc = document.documentElement;
  const caseRect = root.getBoundingClientRect();
  const overflowing = [];
  for (const el of all('.case-header, .case-header *, .detail-section, .detail-section *')) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && (rect.right > window.innerWidth + 1 || rect.left < -1)) {
      overflowing.push({
        tag: el.tagName.toLowerCase(),
        className: typeof el.className === 'string' ? el.className : '',
        left: Math.round(rect.left),
        right: Math.round(rect.right),
      });
    }
  }
  const layout = {
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    scrollWidth: doc.scrollWidth,
    clientWidth: doc.clientWidth,
    horizontalOverflow: doc.scrollWidth > doc.clientWidth + 1,
    caseLeft: Math.round(caseRect.left),
    caseRight: Math.round(caseRect.right),
    caseScrollWidth: root.scrollWidth,
    caseClientWidth: root.clientWidth,
    overflowing: overflowing.slice(0, 10),
    overflowingCount: overflowing.length,
  };

  const main = document.querySelector('.main');
  if (main) main.scrollTop = 0;
  if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
  const detail = document.querySelector('.diff-detail');
  const detailRect = detail ? detail.getBoundingClientRect() : { bottom: 0 };
  return { kind, boxes, dom, styling, layout, needed: Math.ceil(detailRect.bottom + 32) };
})()`;

const PAGE_SCRIPT = `(() => {
  const text = (el) => (el?.textContent ?? '').replace(/\\s+/g, ' ').trim();
  const kindFromClass = (el) => el.classList.contains('is-added')
    ? 'added'
    : el.classList.contains('is-removed')
      ? 'removed'
      : el.classList.contains('is-format')
        ? 'formatOnly'
        : el.classList.contains('is-modified')
          ? 'modified'
          : null;
  const summary = {};
  document.querySelectorAll('.diff-summary .summary-card').forEach((card) => {
    const kind = kindFromClass(card);
    if (kind) summary[kind] = Number.parseInt(text(card.querySelector('.summary-value')), 10);
  });
  const tree = [...document.querySelectorAll('.diff-tree-case')].map((btn) => ({
    file: btn.dataset.file ?? '',
    kind: kindFromClass(btn),
    badge: text(btn.querySelector('.diff-status-badge')),
    title: text(btn.querySelector('.diff-tree-case-title')),
  }));
  const emptyEl = document.querySelector('.diff-empty');
  const doc = document.documentElement;
  return {
    lang: doc.lang,
    summary,
    tree,
    treeFiles: tree.map((item) => item.file),
    rangeNote: text(document.querySelector('.diff-range-note')),
    navCount: text(document.querySelector('.diff-nav-count')),
    selectedFile: text(document.querySelector('.case-diff-file')),
    empty: emptyEl ? text(emptyEl) : null,
    layout: {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      horizontalOverflow: doc.scrollWidth > doc.clientWidth + 1,
    },
  };
})()`;

const { values } = parseArgs({
  options: {
    root: { type: 'string' },
    project: { type: 'string' },
    url: { type: 'string' },
    out: { type: 'string' },
    range: { type: 'string', default: 'base..format' },
    width: { type: 'string', default: '1440' },
    session: { type: 'string' },
  },
});

if (values.out === undefined || values.out.trim() === '') {
  console.error('missing required option: --out=<evidence-dir>');
  process.exit(2);
}
if (values.url === undefined && (values.root === undefined || values.root.trim() === '')) {
  console.error('missing required option: --root=<fixture-repo-dir> (or pass --url=<running-fixture-server>)');
  process.exit(2);
}

const outDir = resolve(values.out);
const shotsDir = join(outDir, 'shots');
mkdirSync(shotsDir, { recursive: true });

const width = Number.parseInt(values.width, 10);
if (!Number.isInteger(width) || width < 320) {
  console.error(`invalid width: ${values.width}`);
  process.exit(2);
}

const projectRoot = resolve(values.project ?? resolve(here, '..', '..', '..'));
const session = values.session ?? `testx-diff-review-${process.pid}`;
const rangeSpecs = [...new Set([values.range, ...PRESET_RANGES])];

let fixtureServer = null;
let baseUrl;
try {
  if (values.url !== undefined) {
    baseUrl = new URL(values.url);
    if (!baseUrl.pathname.endsWith('/')) baseUrl.pathname = `${baseUrl.pathname}/`;
  } else {
    fixtureServer = await startFixtureServer({ root: values.root, projectRoot, host: '127.0.0.1', port: 0 });
    baseUrl = new URL(fixtureServer.url);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

async function ab(args, options = {}) {
  const full = ['--session', session, ...(options.json ? ['--json'] : []), ...args];
  try {
    const { stdout } = await execFileAsync('agent-browser', full, { maxBuffer: 64 * 1024 * 1024 });
    return stdout;
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new Error('agent-browser CLI is not available on PATH; install it or provide a browser environment');
    }
    const detail = [error?.stdout, error?.stderr].filter(Boolean).join('\n').trim();
    throw new Error(
      `agent-browser ${args.join(' ')} failed${detail ? `:\n${detail}` : `: ${error?.message ?? String(error)}`}`,
    );
  }
}

async function evalJson(script) {
  const encoded = Buffer.from(script, 'utf8').toString('base64');
  const stdout = await ab(['eval', '-b', encoded], { json: true });
  const parsed = JSON.parse(stdout);
  if (!parsed.success) throw new Error(`browser eval failed: ${stdout}`);
  return parsed.data.result;
}

async function readDiagnostics() {
  let consoleLogs = '';
  let errors = '';
  try {
    consoleLogs = (await ab(['console'])).trim();
  } catch (error) {
    consoleLogs = `console read failed: ${error instanceof Error ? error.message : String(error)}`;
  }
  try {
    errors = (await ab(['errors'])).trim();
  } catch (error) {
    errors = `errors read failed: ${error instanceof Error ? error.message : String(error)}`;
  }
  return { console: consoleLogs, errors };
}

async function waitFor(script, timeoutMs = 15000) {
  const start = Date.now();
  for (;;) {
    const result = await evalJson(script);
    if (result) return result;
    if (Date.now() - start > timeoutMs) throw new Error(`waitFor timeout: ${script}`);
    await sleep(100);
  }
}

async function setViewport(height) {
  await ab(['set', 'viewport', String(width), String(height)]);
  await sleep(120);
}

async function shot(path) {
  await ab(['screenshot', path]);
}

function slugify(value) {
  return value
    .replace(/\.testx\.yaml$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function reviewUrl(range) {
  const url = new URL(baseUrl);
  url.searchParams.set('view', 'review');
  url.searchParams.set('range', range);
  url.searchParams.set('lang', 'en');
  return url.toString();
}

function rangeSlug(range) {
  return range
    .replace(/\.\./g, '-to-')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function fetchDiff(range) {
  const url = new URL('api/diff', baseUrl);
  url.searchParams.set('range', range);
  const response = await fetch(url);
  const payload = await response.json();
  if (!response.ok || payload.ok === false) {
    throw new Error(`GET ${url} failed (${response.status}): ${JSON.stringify(payload)}`);
  }
  return payload;
}

const data = {
  schema: 'testx/diff-review-capture@1',
  capturedAt: new Date().toISOString(),
  fixtureRoot: values.root === undefined ? null : resolve(values.root),
  projectRoot,
  baseUrl: baseUrl.toString(),
  range: values.range,
  width,
  apiRanges: {},
  groups: GROUPS,
  cases: [],
  ranges: {},
};

let browserOpened = false;
try {
  console.log(`Fetching diff API payloads from ${baseUrl.toString()}`);
  for (const spec of rangeSpecs) {
    data.apiRanges[spec] = await fetchDiff(spec);
  }

  const initialSummary = data.apiRanges[values.range].summary;
  const initialTotal =
    initialSummary.added + initialSummary.removed + initialSummary.modified + initialSummary.formatOnly;

  console.log('Opening browser session');
  browserOpened = true;
  await setViewport(1000);
  await ab(['open', reviewUrl(values.range)]);
  if (initialTotal === 0) {
    await waitFor(`Boolean(document.querySelector('.diff-empty'))`);
  } else {
    await waitFor(
      `document.querySelectorAll('.diff-tree-case').length === ${initialTotal} && Boolean(document.querySelector('.case-diff'))`,
    );
  }
  await sleep(400);

  const initialPage = await evalJson(PAGE_SCRIPT);
  await evalJson(`(() => {
    document.querySelectorAll('.testx-redbox').forEach((el) => el.classList.remove('testx-redbox'));
    const main = document.querySelector('.main');
    if (main) main.scrollTop = 0;
    if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
    return true;
  })()`);
  await setViewport(1000);
  const overviewShot = 'shots/00-overview.png';
  await shot(join(outDir, overviewShot));
  data.ranges[values.range] = {
    ...initialPage,
    screenshot: overviewShot,
    diagnostics: await readDiagnostics(),
  };

  if (initialTotal > 0) {
    let index = 0;
    for (const item of CASES) {
      index += 1;
      const clicked = await evalJson(`(() => {
        const btn = document.querySelector(${JSON.stringify(`.diff-tree-case[data-file="${item.file}"]`)});
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      if (!clicked) throw new Error(`case not found in review tree: ${item.file}`);

      await waitFor(`document.querySelector('.case-diff-file')?.textContent?.trim() === ${JSON.stringify(item.file)}`);
      await sleep(120);
      await evalJson(`(() => {
        document.querySelector(${JSON.stringify(`.diff-tree-case[data-file="${item.file}"]`)})?.scrollIntoView({ block: 'center' });
        return true;
      })()`);

      const annotated = await evalJson(CASE_SCRIPT);
      if (annotated.dom === null) throw new Error(`case diff view not rendered for ${item.file}`);
      const viewportHeight = Math.max(680, Math.min(4400, annotated.needed));
      await setViewport(viewportHeight);

      const padded = String(index).padStart(2, '0');
      const shotName = `${padded}-${slugify(item.file)}.png`;
      await shot(join(shotsDir, shotName));
      data.cases.push({
        index,
        group: item.group,
        file: item.file,
        note: item.note,
        kind: annotated.kind,
        boxes: annotated.boxes,
        screenshot: `shots/${shotName}`,
        viewport: { width, height: viewportHeight },
        dom: annotated.dom,
        styling: annotated.styling,
        layout: annotated.layout,
      });
      console.log(`${padded} ${item.file} (${annotated.kind}, ${annotated.boxes.length} boxes, h=${viewportHeight})`);
    }
  }

  // Other preset ranges: UI summary/tree snapshots plus screenshots.
  const rangeIndex = new Map(PRESET_RANGES.map((spec, i) => [spec, 90 + i]));
  for (const spec of PRESET_RANGES) {
    if (spec === values.range) continue;
    const payload = data.apiRanges[spec];
    const total =
      payload.summary.added + payload.summary.removed + payload.summary.modified + payload.summary.formatOnly;
    await setViewport(900);
    await ab(['open', reviewUrl(spec)]);
    if (total === 0) {
      await waitFor(`Boolean(document.querySelector('.diff-empty'))`);
    } else {
      await waitFor(
        `document.querySelectorAll('.diff-tree-case').length === ${total} && Boolean(document.querySelector('.case-diff'))`,
      );
    }
    await sleep(350);
    const page = await evalJson(PAGE_SCRIPT);
    const prefix = String(rangeIndex.get(spec) ?? 99).padStart(2, '0');
    const shotName = `${prefix}-range-${rangeSlug(spec)}.png`;
    await shot(join(shotsDir, shotName));
    data.ranges[spec] = {
      ...page,
      screenshot: `shots/${shotName}`,
      diagnostics: await readDiagnostics(),
    };
  }
} finally {
  if (browserOpened) {
    try {
      await ab(['close']);
    } catch {
      // The browser session may already be gone; nothing else to clean up.
    }
  }
  if (fixtureServer !== null) {
    await fixtureServer.close().catch(() => undefined);
  }
}

writeFileSync(join(outDir, 'data.json'), `${JSON.stringify(data, null, 2)}\n`);
console.log(`Captured ${data.cases.length} changed cases, ${Object.keys(data.ranges).length} ranges in ${outDir}`);
