#!/usr/bin/env node
/**
 * Verifies consistency between the semantic diff API payload and the rendered
 * testxify diff review view captured in `data.json` by `capture.mjs`.
 *
 * Writes `consistency.json` and `consistency.md` into the output directory.
 * Exits 1 when any inconsistency is found.
 *
 * Usage:
 *   node uat/scripts/diff-review/check.mjs \
 *     --data=<evidence-dir>/data.json [--out=<evidence-dir>]
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseArgs } from 'node:util';

const EXPECTED_RANGES = {
  'base..format': { added: 3, removed: 2, modified: 36, formatOnly: 3 },
  'base..semantic': { added: 3, removed: 2, modified: 36, formatOnly: 0 },
  'semantic..format': { added: 0, removed: 0, modified: 0, formatOnly: 3 },
  'format..format': { added: 0, removed: 0, modified: 0, formatOnly: 0 },
};

const UNCHANGED_BASELINES = ['unchanged/stable-checkout-flow.testx.yaml', 'account/stable-profile-menu.testx.yaml'];

const KIND_LABEL = { added: 'Added', modified: 'Modified', removed: 'Removed', formatOnly: 'Format-only' };
const KIND_CLASS = { added: 'is-added', modified: 'is-modified', removed: 'is-removed', formatOnly: 'is-format' };
const KIND_SHORT = { added: 'A', modified: 'M', removed: 'D', formatOnly: 'F' };
const KIND_NOTE = {
  added: { className: 'is-added', text: 'This case was added in this revision range.' },
  removed: { className: 'is-removed', text: 'This case was removed in this revision range.' },
  formatOnly: {
    className: 'is-format',
    text: 'Only formatting changed for this case; there are no semantic differences.',
  },
};
const STEP_BADGE = { added: 'Added step', removed: 'Removed step', modified: 'Modified step' };
const MANAGED_FIELDS = new Set([
  'title',
  'description',
  'status',
  'priority',
  'owner',
  'id',
  'tags',
  'preconditions',
  'steps',
  'meta',
]);
const DISPLAY_FIELD_LABEL = { action: 'Action', expect: 'Expect', note: 'Note' };

const { values } = parseArgs({
  options: {
    data: { type: 'string' },
    out: { type: 'string' },
  },
});

if (values.data === undefined || values.data.trim() === '') {
  console.error('missing required option: --data=<data.json>');
  process.exit(2);
}

const dataPath = resolve(values.data);
const data = JSON.parse(readFileSync(dataPath, 'utf8'));
const dataDir = dirname(dataPath);
const outDir = resolve(values.out ?? dataDir);
mkdirSync(outDir, { recursive: true });

const sections = [];
function makeSection(name) {
  const section = { name, checks: 0, failures: [] };
  sections.push(section);
  return section;
}
function assert(section, condition, message, context) {
  section.checks += 1;
  if (!condition) {
    section.failures.push(context === undefined ? message : { message, context });
    return false;
  }
  return true;
}

const norm = (value) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const blockText = (value) =>
  String(value ?? '')
    .replace(/\r\n/g, '\n')
    .trim();
const formatUnknown = (value) => {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
};
const has = (obj, key) => obj !== null && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key);
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const stripAnsi = (value) => String(value ?? '').replace(/\x1b\[[0-9;]*m/g, '');
const sameBlockList = (actual, expected) =>
  actual.length === expected.length && actual.every((value, index) => blockText(value) === blockText(expected[index]));
const fileBase = (file) =>
  file
    .split('/')
    .pop()
    .replace(/\.testx\.yaml$/, '');

function valuesEqual(a, b) {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

// Mirrors diffSequence() in src/testxify/web/diff.ts for preconditions lists.
function diffSequence(base, head) {
  const n = base.length;
  const m = head.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = valuesEqual(base[i], head[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const matchedBase = new Set();
  const matchedHead = new Set();
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (valuesEqual(base[i], head[j])) {
      matchedBase.add(i);
      matchedHead.add(j);
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  const entries = [];
  for (let hi = 0; hi < m; hi += 1) {
    entries.push({ op: matchedHead.has(hi) ? 'unchanged' : 'added', value: head[hi], order: hi * 2 });
  }
  for (let bi = 0; bi < n; bi += 1) {
    if (matchedBase.has(bi)) continue;
    entries.push({ op: 'removed', value: base[bi], order: bi * 2 - 1 });
  }
  entries.sort((a, b) => a.order - b.order);
  return entries;
}

function fieldOf(diff, name) {
  return (diff?.fields ?? []).find((field) => field.field === name);
}

function apiCaseEntries(payload) {
  const entries = [];
  for (const item of payload.added ?? []) entries.push({ kind: 'added', file: item.file, item });
  for (const item of payload.modified ?? []) entries.push({ kind: 'modified', file: item.file, item });
  for (const item of payload.removed ?? []) entries.push({ kind: 'removed', file: item.file, item });
  for (const item of payload.formatOnly ?? []) entries.push({ kind: 'formatOnly', file: item.file, item });
  return entries;
}

function apiPayloadFiles(payload) {
  return new Set([
    ...(payload.added ?? []).map((item) => item.file),
    ...(payload.removed ?? []).map((item) => item.file),
    ...(payload.modified ?? []).map((item) => item.file),
    ...(payload.formatOnly ?? []).map((item) => item.file),
  ]);
}

function checkDiagnostics(section, label, diagnostics) {
  const errors = stripAnsi(diagnostics?.errors ?? '').trim();
  const consoleText = stripAnsi(diagnostics?.console ?? '')
    .replace(/✓\s*Done/g, '')
    .trim();
  assert(section, errors === '', `${label}: page errors were reported`, { errors });
  assert(section, consoleText === '', `${label}: unexpected console output`, { console: consoleText });
}

function checkScreenshot(section, label, relativePath) {
  assert(section, typeof relativePath === 'string' && relativePath !== '', `${label}: screenshot path missing`);
  if (typeof relativePath !== 'string' || relativePath === '') return;
  assert(section, existsSync(join(dataDir, relativePath)), `${label}: screenshot file does not exist`, {
    screenshot: relativePath,
  });
}

// ---------------------------------------------------------------------------
// Ranges, page counts, tree, empty state, diagnostics, layout, screenshots
// ---------------------------------------------------------------------------

const rangeSection = makeSection('ranges');
const pageSection = makeSection('page');
const layoutSection = makeSection('layout');

assert(rangeSection, data.schema === 'testx/diff-review-capture@1', 'unexpected capture schema', {
  schema: data.schema,
});
assert(rangeSection, data.range === 'base..format', 'capture must use the base..format range for case coverage', {
  range: data.range,
});

const apiRanges = data.apiRanges ?? {};
const uiRanges = data.ranges ?? {};

for (const spec of Object.keys(EXPECTED_RANGES)) {
  const payload = apiRanges[spec];
  if (!assert(rangeSection, payload !== undefined && payload.ok !== false, `${spec}: API payload missing`)) continue;
  const summary = {
    added: payload.summary?.added ?? 0,
    removed: payload.summary?.removed ?? 0,
    modified: payload.summary?.modified ?? 0,
    formatOnly: payload.summary?.formatOnly ?? 0,
  };
  const expected = EXPECTED_RANGES[spec];
  assert(
    rangeSection,
    summary.added === expected.added &&
      summary.removed === expected.removed &&
      summary.modified === expected.modified &&
      summary.formatOnly === expected.formatOnly,
    `${spec}: API summary does not match the fixture invariants`,
    { actual: summary, expected },
  );
  const listed = {
    added: (payload.added ?? []).length,
    removed: (payload.removed ?? []).length,
    modified: (payload.modified ?? []).length,
    formatOnly: (payload.formatOnly ?? []).length,
  };
  assert(rangeSection, isDeepStrictEqual(listed, summary), `${spec}: API lists do not match API summary`, {
    listed,
    summary,
  });
  if (spec === 'format..format') {
    assert(rangeSection, payload.base === payload.head, `${spec}: empty range must resolve to the same revision`, {
      base: payload.base,
      head: payload.head,
    });
  } else {
    assert(rangeSection, payload.base !== payload.head, `${spec}: range must resolve to two revisions`, {
      base: payload.base,
      head: payload.head,
    });
  }
  const files = apiPayloadFiles(payload);
  for (const baseline of UNCHANGED_BASELINES) {
    assert(rangeSection, !files.has(baseline), `${spec}: unchanged baseline case appears in the diff`, {
      file: baseline,
    });
  }

  const ui = uiRanges[spec];
  if (!assert(pageSection, ui !== undefined, `${spec}: UI range snapshot missing`)) continue;
  assert(pageSection, ui.lang === 'en', `${spec}: UI locale is not English`, { lang: ui.lang });
  const uiSummary = {
    added: ui.summary?.added ?? 0,
    removed: ui.summary?.removed ?? 0,
    modified: ui.summary?.modified ?? 0,
    formatOnly: ui.summary?.formatOnly ?? 0,
  };
  assert(pageSection, isDeepStrictEqual(uiSummary, summary), `${spec}: UI summary counts do not match the API`, {
    ui: uiSummary,
    api: summary,
  });
  const treeFiles = ui.treeFiles ?? [];
  assert(
    pageSection,
    treeFiles.length === files.size &&
      new Set(treeFiles).size === treeFiles.length &&
      treeFiles.every((file) => files.has(file)),
    `${spec}: review tree cases do not match the API changed cases`,
    { tree: treeFiles.length, api: files.size },
  );
  for (const treeItem of ui.tree ?? []) {
    assert(pageSection, files.has(treeItem.file), `${spec}: unexpected tree entry`, { file: treeItem.file });
    const apiEntry = apiCaseEntries(payload).find((entry) => entry.file === treeItem.file);
    if (apiEntry === undefined) continue;
    assert(pageSection, treeItem.kind === apiEntry.kind, `${spec}: tree row kind mismatch`, {
      file: treeItem.file,
      ui: treeItem.kind,
      api: apiEntry.kind,
    });
    assert(pageSection, treeItem.badge === KIND_SHORT[apiEntry.kind], `${spec}: tree row badge mismatch`, {
      file: treeItem.file,
      badge: treeItem.badge,
      expected: KIND_SHORT[apiEntry.kind],
    });
  }
  const total = summary.added + summary.removed + summary.modified + summary.formatOnly;
  if (total === 0) {
    assert(
      pageSection,
      typeof ui.empty === 'string' && ui.empty.includes('No changes found'),
      `${spec}: empty state missing`,
      {
        empty: ui.empty,
      },
    );
    assert(pageSection, treeFiles.length === 0, `${spec}: empty diff must not list tree cases`);
  } else {
    assert(pageSection, ui.empty === null, `${spec}: non-empty diff shows the empty state`, { empty: ui.empty });
    assert(pageSection, files.has(ui.selectedFile), `${spec}: selected case is not in the change list`, {
      selectedFile: ui.selectedFile,
    });
    if (typeof ui.rangeNote === 'string' && ui.rangeNote !== '') {
      assert(
        pageSection,
        ui.rangeNote.includes(payload.base) && ui.rangeNote.includes(payload.head),
        `${spec}: resolved range note does not show the API revisions`,
        { rangeNote: ui.rangeNote, base: payload.base, head: payload.head },
      );
    } else {
      assert(pageSection, false, `${spec}: resolved range note missing`);
    }
    if (total > 1) {
      assert(
        pageSection,
        new RegExp(`^\\d+\\s*\\/\\s*${total}$`).test(ui.navCount ?? ''),
        `${spec}: navigation count does not match the total`,
        { navCount: ui.navCount, total },
      );
    }
  }
  checkDiagnostics(pageSection, spec, ui.diagnostics);
  if (ui.layout !== undefined) {
    assert(layoutSection, ui.layout.horizontalOverflow === false, `${spec}: page has horizontal overflow`, ui.layout);
  }
  checkScreenshot(pageSection, spec, ui.screenshot);
}

// ---------------------------------------------------------------------------
// Case-level consistency
// ---------------------------------------------------------------------------

const caseSection = makeSection('cases');
const stylingSection = makeSection('styling');
const layoutCaseSection = makeSection('case-layout');

const mainPayload = apiRanges['base..format'];
if (mainPayload !== undefined) {
  const apiCases = apiCaseEntries(mainPayload);
  const apiByFile = new Map();
  for (const entry of apiCases) apiByFile.set(entry.file, entry);

  const capturedCases = data.cases ?? [];
  const capturedFiles = capturedCases.map((item) => item.file);
  assert(caseSection, capturedFiles.length === new Set(capturedFiles).size, 'captured cases contain duplicate files', {
    duplicates: capturedFiles.filter((file, index) => capturedFiles.indexOf(file) !== index),
  });
  assert(
    caseSection,
    capturedCases.length === apiCases.length && apiCases.every((entry) => capturedFiles.includes(entry.file)),
    'captured case set does not match the base..format API case set',
    {
      captured: capturedCases.length,
      expected: apiCases.length,
      missing: apiCases.filter((entry) => !capturedFiles.includes(entry.file)).map((entry) => entry.file),
      extra: capturedFiles.filter((file) => !apiByFile.has(file)),
    },
  );
  for (const entry of apiCases) {
    assert(caseSection, capturedFiles.includes(entry.file), `missing captured case`, {
      file: entry.file,
      kind: entry.kind,
    });
  }
  for (let index = 0; index < capturedCases.length; index += 1) {
    assert(caseSection, capturedCases[index].index === index + 1, 'captured case indexes are not sequential', {
      file: capturedCases[index].file,
      index: capturedCases[index].index,
    });
  }

  let oldValueTotal = 0;
  let markerTotal = 0;
  let markerContainerTotal = 0;
  let casesPassed = 0;

  for (const captured of capturedCases) {
    const apiEntry = apiByFile.get(captured.file);
    if (apiEntry === undefined) continue;
    const beforeFailures =
      caseSection.failures.length + stylingSection.failures.length + layoutCaseSection.failures.length;
    const file = captured.file;
    const kind = apiEntry.kind;
    const item = apiEntry.item;
    const dom = captured.dom;

    // Common checks.
    assert(caseSection, captured.kind === kind, `${file}: captured kind mismatch`, {
      captured: captured.kind,
      api: kind,
    });
    assert(caseSection, dom !== null && dom !== undefined, `${file}: DOM facts missing`);
    if (dom === null || dom === undefined) continue;
    assert(caseSection, dom.kind === kind, `${file}: rendered card kind mismatch`, { rendered: dom.kind, api: kind });
    assert(caseSection, dom.file === file, `${file}: rendered file label mismatch`, { rendered: dom.file });
    assert(
      caseSection,
      dom.badge !== null &&
        dom.badge.text === KIND_LABEL[kind] &&
        dom.badge.className.split(/\s+/).includes(KIND_CLASS[kind]),
      `${file}: kind badge mismatch`,
      { badge: dom.badge, expected: KIND_LABEL[kind] },
    );

    // Kind notes.
    const expectedNote = KIND_NOTE[kind];
    if (expectedNote === undefined) {
      assert(caseSection, (dom.notes ?? []).length === 0, `${file}: modified case must not show a kind note`, {
        notes: dom.notes,
      });
    } else {
      const note = dom.notes?.[0];
      assert(
        caseSection,
        (dom.notes ?? []).length === 1 &&
          note.text === expectedNote.text &&
          note.className.split(/\s+/).includes(expectedNote.className),
        `${file}: kind note mismatch`,
        { notes: dom.notes, expected: expectedNote },
      );
    }

    // Moved-from note.
    const expectedMoved =
      kind === 'modified' && typeof item.fromFile === 'string' ? `Moved from ${item.fromFile}` : null;
    assert(caseSection, (dom.movedFrom ?? null) === expectedMoved, `${file}: moved-from note mismatch`, {
      rendered: dom.movedFrom,
      expected: expectedMoved,
    });

    // Old-value styling and markers.
    const oldElements = captured.styling?.oldValueElements ?? [];
    const oldViolations = captured.styling?.oldValueViolations ?? [];
    const markers = captured.styling?.markers ?? [];
    const markerContainers = captured.styling?.markerContainers ?? [];
    oldValueTotal += oldElements.length;
    markerTotal += markers.length;
    markerContainerTotal += markerContainers.length;
    assert(stylingSection, oldViolations.length === 0, `${file}: old values are not struck through`, {
      violations: oldViolations.slice(0, 5),
    });
    const invalidMarkers = markers.filter((marker) => !marker.valid);
    assert(stylingSection, invalidMarkers.length === 0, `${file}: old/new markers are inconsistent`, {
      invalid: invalidMarkers.slice(0, 5),
    });
    const invalidContainers = markerContainers.filter((container) => !container.valid);
    assert(stylingSection, invalidContainers.length === 0, `${file}: old/new marker containers are inconsistent`, {
      invalid: invalidContainers.slice(0, 5),
    });

    // Layout.
    assert(layoutCaseSection, captured.layout?.horizontalOverflow === false, `${file}: page has horizontal overflow`, {
      layout: captured.layout,
    });
    assert(
      layoutCaseSection,
      captured.layout?.caseScrollWidth <= captured.layout?.caseClientWidth + 1,
      `${file}: diff card overflows horizontally`,
      { layout: captured.layout },
    );
    assert(
      layoutCaseSection,
      captured.layout?.overflowingCount === 0,
      `${file}: changed content extends outside the viewport`,
      { layout: captured.layout },
    );
    checkScreenshot(stylingSection, `${file} screenshot`, captured.screenshot);

    if (kind === 'modified') {
      checkModifiedCase(caseSection, captured, apiEntry);
    } else {
      checkStaticCase(caseSection, captured, apiEntry);
    }

    const afterFailures =
      caseSection.failures.length + stylingSection.failures.length + layoutCaseSection.failures.length;
    if (afterFailures === beforeFailures) casesPassed += 1;
  }

  assert(stylingSection, oldValueTotal > 0, 'fixture produced no old-value elements to verify strikethrough');
  assert(stylingSection, markerTotal > 0, 'fixture produced no old/new markers to verify');
  assert(stylingSection, markerContainerTotal > 0, 'fixture produced no marker containers to verify');
  data.summaryCounts = { oldValueTotal, markerTotal, markerContainerTotal, casesPassed };
}

function checkStaticCase(section, captured, apiEntry) {
  const file = captured.file;
  const dom = captured.dom;
  const viewData = apiEntry.item.data ?? {};

  // Title.
  const expectedTitle =
    typeof viewData.title === 'string' && viewData.title.trim() !== '' ? viewData.title : fileBase(file);
  assert(section, (dom.title?.oldLines ?? []).length === 0, `${file}: static render must not show an old title`, {
    oldLines: dom.title?.oldLines,
  });
  assert(section, norm(dom.title?.current) === norm(expectedTitle), `${file}: title does not match case data`, {
    rendered: dom.title?.current,
    expected: expectedTitle,
  });

  // Description.
  const description =
    typeof viewData.description === 'string' && viewData.description.trim() !== '' ? viewData.description : null;
  if (description === null) {
    assert(section, dom.description === null, `${file}: unexpected description rendered`, {
      description: dom.description,
    });
  } else {
    assert(
      section,
      dom.description !== null &&
        dom.description.stacked === false &&
        blockText(dom.description.plain) === blockText(description),
      `${file}: description does not match case data`,
      { rendered: dom.description, expected: description },
    );
  }

  // Status, priority, owner.
  const expectedStatus = typeof viewData.status === 'string' ? viewData.status : null;
  if (expectedStatus === null) {
    assert(section, dom.status === null, `${file}: unexpected status rendered`, { status: dom.status });
  } else {
    assert(
      section,
      dom.status !== null && dom.status.changed === false && norm(dom.status.value) === norm(expectedStatus),
      `${file}: status does not match case data`,
      { rendered: dom.status, expected: expectedStatus },
    );
  }
  for (const key of ['priority', 'owner']) {
    const expectedValue = typeof viewData[key] === 'string' ? viewData[key] : null;
    const rendered = dom.metaItems?.[key];
    if (expectedValue === null) {
      assert(section, rendered === undefined, `${file}: unexpected ${key} rendered`, { rendered });
    } else {
      assert(
        section,
        rendered !== undefined && rendered.changed === false && norm(rendered.value) === norm(expectedValue),
        `${file}: ${key} does not match case data`,
        { rendered, expected: expectedValue },
      );
    }
  }
  assert(
    section,
    Object.keys(dom.metaItems ?? {}).every((key) => key === 'priority' || key === 'owner'),
    `${file}: unexpected header meta fields rendered`,
    { metaItems: Object.keys(dom.metaItems ?? {}) },
  );

  // ID.
  const expectedId = typeof viewData.id === 'string' ? viewData.id : null;
  const renderedId = dom.facts?.id;
  if (expectedId === null) {
    assert(section, renderedId === undefined, `${file}: unexpected id rendered`, { renderedId });
  } else {
    assert(
      section,
      renderedId !== undefined && renderedId.changed === false && norm(renderedId.value) === norm(expectedId),
      `${file}: id does not match case data`,
      { rendered: renderedId, expected: expectedId },
    );
  }

  // Tags.
  const expectedTags = Array.isArray(viewData.tags) ? viewData.tags.map((tag) => String(tag)) : [];
  const renderedTags = dom.tags ?? [];
  assert(section, renderedTags.length === expectedTags.length, `${file}: tag count mismatch`, {
    rendered: renderedTags.map((tag) => tag.value),
    expected: expectedTags,
  });
  expectedTags.forEach((tag, index) => {
    assert(
      section,
      renderedTags[index]?.value === tag &&
        renderedTags[index]?.added === false &&
        renderedTags[index]?.removed === false,
      `${file}: tag rendering mismatch`,
      { rendered: renderedTags[index], expected: tag },
    );
  });

  // Preconditions.
  const expectedPreconditions = Array.isArray(viewData.preconditions) ? viewData.preconditions : [];
  if (expectedPreconditions.length === 0) {
    assert(section, dom.preconditions === null, `${file}: unexpected preconditions list rendered`, {
      preconditions: dom.preconditions,
    });
  } else {
    assert(
      section,
      dom.preconditions !== null &&
        dom.preconditions.diffList === false &&
        dom.preconditions.entries.length === expectedPreconditions.length,
      `${file}: preconditions list mismatch`,
      { rendered: dom.preconditions, expected: expectedPreconditions },
    );
    expectedPreconditions.forEach((value, index) => {
      const entry = dom.preconditions?.entries[index];
      assert(
        section,
        entry !== undefined &&
          entry.op === 'unchanged' &&
          entry.marker === '' &&
          blockText(entry.value) === blockText(formatUnknown(value)),
        `${file}: precondition rendering mismatch`,
        { rendered: entry, expected: formatUnknown(value) },
      );
    });
  }

  // Steps.
  const headSteps = Array.isArray(viewData.steps) ? viewData.steps : [];
  const expectedSteps = headSteps.map((step, index) => ({
    number: String(index + 1),
    state: 'unchanged',
    badges: [],
    ...stepBodyFrom(step),
  }));
  compareSteps(section, file, dom.steps ?? [], expectedSteps);

  // Meta.
  const headMeta = isRecord(viewData.meta) && Object.keys(viewData.meta).length > 0 ? viewData.meta : null;
  checkMetaBlocks(section, file, dom.metaJson ?? [], headMeta, undefined);

  // Other fields.
  assert(section, (dom.otherFields ?? []).length === 0, `${file}: unexpected fallback field rows`, {
    otherFields: dom.otherFields,
  });
}

function expectedDisplayLabel(field) {
  if (Object.prototype.hasOwnProperty.call(DISPLAY_FIELD_LABEL, field)) return DISPLAY_FIELD_LABEL[field];
  if (field === '') return 'Value';
  return field;
}

function expectedPlainFields(step) {
  if (!isRecord(step)) return [];
  const keys = [
    'action',
    'expect',
    'note',
    ...Object.keys(step).filter((key) => !['action', 'expect', 'note'].includes(key)),
  ];
  return keys
    .filter((key) => step[key] !== undefined)
    .map((key) => ({
      label: expectedDisplayLabel(key),
      changed: false,
      old: [],
      new: [],
      value: formatUnknown(step[key]),
    }));
}

function compareSteps(section, file, renderedSteps, expectedSteps) {
  assert(section, renderedSteps.length === expectedSteps.length, `${file}: step entry count mismatch`, {
    rendered: renderedSteps.length,
    expected: expectedSteps.length,
  });
  const count = Math.max(renderedSteps.length, expectedSteps.length);
  for (let index = 0; index < count; index += 1) {
    const rendered = renderedSteps[index];
    const expected = expectedSteps[index];
    if (rendered === undefined || expected === undefined) {
      assert(section, false, `${file}: missing step entry at position ${index + 1}`, { rendered, expected });
      continue;
    }
    assert(section, rendered.number === expected.number, `${file}: step ${index + 1} number mismatch`, {
      rendered: rendered.number,
      expected: expected.number,
    });
    assert(section, rendered.state === expected.state, `${file}: step ${index + 1} state mismatch`, {
      rendered: rendered.state,
      expected: expected.state,
    });
    const renderedBadges = rendered.badges ?? [];
    assert(
      section,
      renderedBadges.length === expected.badges.length &&
        expected.badges.every((badge, badgeIndex) => renderedBadges[badgeIndex]?.text === badge.text),
      `${file}: step ${index + 1} badge mismatch`,
      { rendered: renderedBadges, expected: expected.badges },
    );
    if (expected.value !== undefined) {
      assert(
        section,
        blockText(rendered.value) === blockText(expected.value),
        `${file}: step ${index + 1} value mismatch`,
        {
          rendered: rendered.value,
          expected: expected.value,
        },
      );
      assert(
        section,
        (rendered.fields ?? []).length === 0,
        `${file}: step ${index + 1} primitive step should not render named fields`,
        { fields: rendered.fields },
      );
      continue;
    }
    const renderedFields = rendered.fields ?? [];
    assert(
      section,
      renderedFields.length === expected.fields.length,
      `${file}: step ${index + 1} field count mismatch`,
      {
        rendered: renderedFields.map((field) => field.label),
        expected: expected.fields.map((field) => field.label),
      },
    );
    const fieldCount = Math.max(renderedFields.length, expected.fields.length);
    for (let fieldIndex = 0; fieldIndex < fieldCount; fieldIndex += 1) {
      const renderedField = renderedFields[fieldIndex];
      const expectedField = expected.fields[fieldIndex];
      if (renderedField === undefined || expectedField === undefined) {
        assert(section, false, `${file}: missing step field at step ${index + 1}`, {
          rendered: renderedField,
          expected: expectedField,
        });
        continue;
      }
      assert(
        section,
        renderedField.label === expectedField.label && renderedField.changed === expectedField.changed,
        `${file}: step ${index + 1} field label/state mismatch`,
        { rendered: { label: renderedField.label, changed: renderedField.changed }, expected: expectedField },
      );
      if (expectedField.changed) {
        assert(
          section,
          sameBlockList(renderedField.old, expectedField.old) && sameBlockList(renderedField.new, expectedField.new),
          `${file}: step ${index + 1} changed field ${expectedField.label} old/new values mismatch`,
          {
            rendered: { old: renderedField.old, new: renderedField.new },
            expected: { old: expectedField.old, new: expectedField.new },
          },
        );
      } else {
        assert(
          section,
          blockText(renderedField.value) === blockText(expectedField.value) &&
            (renderedField.old ?? []).length === 0 &&
            (renderedField.new ?? []).length === 0,
          `${file}: step ${index + 1} field ${expectedField.label} value mismatch`,
          { rendered: renderedField, expected: expectedField },
        );
      }
    }
  }
}

function checkMetaBlocks(section, file, renderedBlocks, headMeta, metaChange) {
  if (metaChange !== undefined) {
    const expected = [];
    if (has(metaChange, 'from'))
      expected.push({ kind: 'removed', classPart: 'is-removed', marker: '−', value: metaChange.from });
    if (has(metaChange, 'to'))
      expected.push({ kind: 'added', classPart: 'is-added', marker: '+', value: metaChange.to });
    assert(section, renderedBlocks.length === expected.length, `${file}: meta diff block count mismatch`, {
      rendered: renderedBlocks.map((block) => block.className),
      expected: expected.map((block) => block.kind),
    });
    expected.forEach((block, index) => {
      const rendered = renderedBlocks[index];
      assert(section, rendered !== undefined && rendered.parseError === null, `${file}: meta block JSON unreadable`, {
        rendered,
      });
      if (rendered === undefined) return;
      assert(
        section,
        rendered.className.split(/\s+/).includes(block.classPart) &&
          rendered.marker === block.marker &&
          isDeepStrictEqual(rendered.value, block.value),
        `${file}: meta ${block.kind} block mismatch`,
        { rendered, expected: block },
      );
    });
    return;
  }
  if (headMeta === null) {
    assert(section, renderedBlocks.length === 0, `${file}: unexpected meta block rendered`, {
      rendered: renderedBlocks.map((block) => block.className),
    });
    return;
  }
  assert(section, renderedBlocks.length === 1, `${file}: plain meta block count mismatch`, {
    rendered: renderedBlocks.map((block) => block.className),
  });
  const rendered = renderedBlocks[0];
  if (rendered === undefined) return;
  assert(
    section,
    rendered.className.trim() === 'meta-json' &&
      rendered.marker === '' &&
      rendered.parseError === null &&
      isDeepStrictEqual(rendered.value, headMeta),
    `${file}: plain meta block mismatch`,
    { rendered, expected: headMeta },
  );
}

function checkModifiedCase(section, captured, apiEntry) {
  const file = captured.file;
  const dom = captured.dom;
  const item = apiEntry.item;
  const diff = item;
  const base = isRecord(item.base) ? item.base : {};
  const head = isRecord(item.head) ? item.head : {};

  // Title.
  const titleChange = fieldOf(diff, 'title');
  const expectedOldTitles =
    titleChange !== undefined && has(titleChange, 'from') ? [formatUnknown(titleChange.from)] : [];
  const expectedCurrent = typeof head.title === 'string' && head.title.trim() !== '' ? head.title : fileBase(file);
  assert(
    section,
    sameBlockList(
      dom.title?.oldLines ?? [],
      expectedOldTitles.map((value) => norm(value)),
    ),
    `${file}: old title lines mismatch`,
    { rendered: dom.title?.oldLines, expected: expectedOldTitles },
  );
  assert(section, norm(dom.title?.current) === norm(expectedCurrent), `${file}: rendered title mismatch`, {
    rendered: dom.title?.current,
    expected: expectedCurrent,
  });

  // Description.
  const descriptionChange = fieldOf(diff, 'description');
  const headDescription =
    typeof head.description === 'string' && head.description.trim() !== '' ? head.description : null;
  if (descriptionChange !== undefined) {
    const expectedOld = has(descriptionChange, 'from') ? [formatUnknown(descriptionChange.from)] : [];
    const expectedNew = has(descriptionChange, 'to') ? [formatUnknown(descriptionChange.to)] : [];
    assert(
      section,
      dom.description !== null && dom.description.stacked === true,
      `${file}: description change must render stacked old/new blocks`,
      { description: dom.description },
    );
    if (dom.description !== null && dom.description.stacked === true) {
      assert(section, sameBlockList(dom.description.old, expectedOld), `${file}: description old block mismatch`, {
        rendered: dom.description.old,
        expected: expectedOld,
      });
      assert(section, sameBlockList(dom.description.new, expectedNew), `${file}: description new block mismatch`, {
        rendered: dom.description.new,
        expected: expectedNew,
      });
    }
  } else if (headDescription === null) {
    assert(section, dom.description === null, `${file}: unexpected description rendered`, {
      description: dom.description,
    });
  } else {
    assert(
      section,
      dom.description !== null &&
        dom.description.stacked === false &&
        blockText(dom.description.plain) === blockText(headDescription),
      `${file}: description does not match case data`,
      { rendered: dom.description, expected: headDescription },
    );
  }

  // Status.
  const statusChange = fieldOf(diff, 'status');
  if (statusChange !== undefined) {
    const expectedOld = has(statusChange, 'from') ? norm(formatUnknown(statusChange.from)) : '';
    const expectedNew = has(statusChange, 'to') ? norm(formatUnknown(statusChange.to)) : '';
    assert(
      section,
      dom.status !== null &&
        dom.status.changed === true &&
        norm(dom.status.old) === expectedOld &&
        norm(dom.status.new) === expectedNew,
      `${file}: status change mismatch`,
      { rendered: dom.status, expected: { old: expectedOld, new: expectedNew } },
    );
  } else {
    const headStatus = typeof head.status === 'string' ? head.status : null;
    if (headStatus === null) {
      assert(section, dom.status === null, `${file}: unexpected status rendered`, { status: dom.status });
    } else {
      assert(
        section,
        dom.status !== null && dom.status.changed === false && norm(dom.status.value) === norm(headStatus),
        `${file}: status does not match case data`,
        { rendered: dom.status, expected: headStatus },
      );
    }
  }

  // Priority and owner.
  for (const key of ['priority', 'owner']) {
    const change = fieldOf(diff, key);
    const headValue = typeof head[key] === 'string' ? head[key] : null;
    const rendered = dom.metaItems?.[key];
    if (change !== undefined) {
      const expectedOld = has(change, 'from') ? norm(formatUnknown(change.from)) : '';
      const expectedNew = has(change, 'to') ? norm(formatUnknown(change.to)) : '';
      assert(
        section,
        rendered !== undefined &&
          rendered.changed === true &&
          norm(rendered.old) === expectedOld &&
          norm(rendered.new) === expectedNew,
        `${file}: ${key} change mismatch`,
        { rendered, expected: { old: expectedOld, new: expectedNew } },
      );
    } else if (headValue === null) {
      assert(section, rendered === undefined, `${file}: unexpected ${key} rendered`, { rendered });
    } else {
      assert(
        section,
        rendered !== undefined && rendered.changed === false && norm(rendered.value) === norm(headValue),
        `${file}: ${key} does not match case data`,
        { rendered, expected: headValue },
      );
    }
  }
  assert(
    section,
    Object.keys(dom.metaItems ?? {}).every((key) => key === 'priority' || key === 'owner'),
    `${file}: unexpected header meta fields rendered`,
    { metaItems: Object.keys(dom.metaItems ?? {}) },
  );

  // ID.
  const idChange = fieldOf(diff, 'id');
  const headId = typeof head.id === 'string' ? head.id : null;
  const renderedId = dom.facts?.id;
  if (idChange !== undefined) {
    const expectedOld = has(idChange, 'from') ? norm(formatUnknown(idChange.from)) : '';
    const expectedNew = has(idChange, 'to') ? norm(formatUnknown(idChange.to)) : '';
    assert(
      section,
      renderedId !== undefined &&
        renderedId.changed === true &&
        norm(renderedId.old) === expectedOld &&
        norm(renderedId.new) === expectedNew,
      `${file}: id change mismatch`,
      { rendered: renderedId, expected: { old: expectedOld, new: expectedNew } },
    );
  } else if (headId === null) {
    assert(section, renderedId === undefined, `${file}: unexpected id rendered`, { renderedId });
  } else {
    assert(
      section,
      renderedId !== undefined && renderedId.changed === false && norm(renderedId.value) === norm(headId),
      `${file}: id does not match case data`,
      { rendered: renderedId, expected: headId },
    );
  }

  // Tags.
  const tagsFieldChange = fieldOf(diff, 'tags');
  const renderedTags = dom.tags ?? [];
  if (tagsFieldChange !== undefined) {
    assert(section, renderedTags.length === 0, `${file}: tags field change should use fallback row, not tags`, {
      tags: renderedTags,
    });
  } else {
    const headTags = Array.isArray(head.tags) ? head.tags.map((tag) => String(tag)) : [];
    const addedTags = diff.tags?.added ?? [];
    const removedTags = diff.tags?.removed ?? [];
    const expectedTags = [
      ...headTags.map((tag) => ({ value: tag, added: addedTags.includes(tag), removed: false })),
      ...removedTags.map((tag) => ({ value: tag, added: false, removed: true })),
    ];
    assert(section, renderedTags.length === expectedTags.length, `${file}: tag count mismatch`, {
      rendered: renderedTags,
      expected: expectedTags,
    });
    expectedTags.forEach((tag, index) => {
      const rendered = renderedTags[index];
      assert(
        section,
        rendered !== undefined &&
          rendered.value === tag.value &&
          rendered.added === tag.added &&
          rendered.removed === tag.removed,
        `${file}: tag rendering mismatch`,
        { rendered, expected: tag },
      );
    });
  }

  // Preconditions.
  const preconditionsField = fieldOf(diff, 'preconditions');
  const basePreconditions = Array.isArray(base.preconditions) ? base.preconditions : null;
  const headPreconditions = Array.isArray(head.preconditions) ? head.preconditions : null;
  const preconditionSequence =
    preconditionsField !== undefined && basePreconditions !== null && headPreconditions !== null
      ? diffSequence(basePreconditions, headPreconditions)
      : null;
  if (preconditionsField !== undefined && preconditionSequence === null) {
    assert(section, dom.preconditions === null, `${file}: precondition field fallback must not render a list`, {
      preconditions: dom.preconditions,
    });
  } else if (preconditionSequence !== null) {
    const renderedEntries = dom.preconditions?.entries ?? [];
    const expectedEntries = preconditionSequence.map((entry) => ({
      op: entry.op,
      marker: entry.op === 'added' ? '+' : entry.op === 'removed' ? '−' : '',
      value: formatUnknown(entry.value),
    }));
    assert(
      section,
      dom.preconditions !== null &&
        dom.preconditions.diffList === true &&
        renderedEntries.length === expectedEntries.length,
      `${file}: precondition diff list mismatch`,
      { rendered: dom.preconditions, expected: expectedEntries },
    );
    expectedEntries.forEach((entry, index) => {
      const rendered = renderedEntries[index];
      assert(
        section,
        rendered !== undefined &&
          rendered.op === entry.op &&
          rendered.marker === entry.marker &&
          blockText(rendered.value) === blockText(entry.value),
        `${file}: precondition entry mismatch`,
        { rendered, expected: entry },
      );
    });
  } else {
    const expectedPreconditions = headPreconditions ?? [];
    if (expectedPreconditions.length === 0) {
      assert(section, dom.preconditions === null, `${file}: unexpected preconditions list rendered`, {
        preconditions: dom.preconditions,
      });
    } else {
      assert(
        section,
        dom.preconditions !== null &&
          dom.preconditions.diffList === false &&
          dom.preconditions.entries.length === expectedPreconditions.length,
        `${file}: preconditions list mismatch`,
        { rendered: dom.preconditions, expected: expectedPreconditions },
      );
      expectedPreconditions.forEach((value, index) => {
        const entry = dom.preconditions?.entries[index];
        assert(
          section,
          entry !== undefined &&
            entry.op === 'unchanged' &&
            entry.marker === '' &&
            blockText(entry.value) === blockText(formatUnknown(value)),
          `${file}: precondition rendering mismatch`,
          { rendered: entry, expected: formatUnknown(value) },
        );
      });
    }
  }

  // Steps.
  const stepsField = fieldOf(diff, 'steps');
  if (stepsField !== undefined) {
    assert(section, (dom.steps ?? []).length === 0, `${file}: steps field fallback must not render step cards`, {
      steps: dom.steps,
    });
  } else {
    const headSteps = Array.isArray(head.steps) ? head.steps : [];
    const ops = Array.isArray(diff.steps) ? diff.steps : [];
    const entries = buildExpectedSteps(headSteps, ops);
    compareSteps(section, file, dom.steps ?? [], entries);
  }

  // Meta.
  const metaChange = fieldOf(diff, 'meta');
  const headMeta = isRecord(head.meta) && Object.keys(head.meta).length > 0 ? head.meta : null;
  checkMetaBlocks(section, file, dom.metaJson ?? [], headMeta, metaChange);

  // Other changes fallback rows.
  const expectedOther = [];
  for (const change of diff.fields ?? []) {
    if (!MANAGED_FIELDS.has(change.field)) {
      expectedOther.push({
        label: change.field === '' ? 'Value' : change.field,
        old: has(change, 'from') ? [formatUnknown(change.from)] : [],
        new: has(change, 'to') ? [formatUnknown(change.to)] : [],
      });
      continue;
    }
    if (change.field === 'tags') {
      if (tagsFieldChange !== undefined) {
        expectedOther.push({
          label: 'tags',
          old: has(change, 'from') ? [formatUnknown(change.from)] : [],
          new: has(change, 'to') ? [formatUnknown(change.to)] : [],
        });
      }
      continue;
    }
    if (change.field === 'preconditions') {
      if (preconditionsField !== undefined && preconditionSequence === null) {
        expectedOther.push({
          label: 'preconditions',
          old: has(change, 'from') ? [formatUnknown(change.from)] : [],
          new: has(change, 'to') ? [formatUnknown(change.to)] : [],
        });
      }
      continue;
    }
    if (change.field === 'steps') {
      if (stepsField !== undefined) {
        expectedOther.push({
          label: 'steps',
          old: has(change, 'from') ? [formatUnknown(change.from)] : [],
          new: has(change, 'to') ? [formatUnknown(change.to)] : [],
        });
      }
    }
  }
  const renderedOther = dom.otherFields ?? [];
  assert(section, renderedOther.length === expectedOther.length, `${file}: fallback field row count mismatch`, {
    rendered: renderedOther.map((row) => row.label),
    expected: expectedOther.map((row) => row.label),
  });
  expectedOther.forEach((row, index) => {
    const rendered = renderedOther[index];
    assert(
      section,
      rendered !== undefined &&
        rendered.label === row.label &&
        sameBlockList(rendered.old, row.old) &&
        sameBlockList(rendered.new, row.new),
      `${file}: fallback field row mismatch for ${row.label}`,
      { rendered, expected: row },
    );
  });
}

function buildExpectedSteps(headSteps, ops) {
  const added = new Map();
  const modified = new Map();
  const removed = [];
  const reordered = new Map();
  for (const change of ops) {
    if (change.op === 'added') added.set(change.index, change.step);
    else if (change.op === 'modified') modified.set(change.index, change);
    else if (change.op === 'removed') removed.push(change);
    else if (change.op === 'reordered') reordered.set(change.toIndex, change.fromIndex);
  }
  const entries = [];
  headSteps.forEach((step, index) => {
    const addition = added.has(index);
    const modification = modified.get(index);
    const movedFrom = reordered.get(index);
    const state = addition
      ? 'added'
      : modification !== undefined
        ? 'modified'
        : movedFrom !== undefined
          ? 'reordered'
          : 'unchanged';
    const expected = {
      order: index * 2,
      number: String(index + 1),
      state,
      badges: [],
      fields: [],
      value: undefined,
    };
    if (state === 'added') {
      expected.badges = [{ text: STEP_BADGE.added }];
      applyStepBody(expected, added.get(index));
    } else if (state === 'modified') {
      expected.badges = [{ text: STEP_BADGE.modified }];
      applyModifiedStepBody(expected, step, modification);
    } else {
      if (state === 'reordered') expected.badges = [{ text: `Moved from step ${movedFrom + 1}` }];
      applyStepBody(expected, step);
    }
    entries.push(expected);
  });
  removed.forEach((change, position) => {
    entries.push({
      order: change.index * 2 - 1,
      number: String(change.index + 1),
      state: 'removed',
      badges: [{ text: STEP_BADGE.removed }],
      fields: [],
      value: undefined,
      ...stepBodyFrom(change.step),
      position,
    });
  });
  entries.sort((a, b) => a.order - b.order);
  return entries;
}

function stepBodyFrom(step) {
  if (isRecord(step)) return { fields: expectedPlainFields(step) };
  return { value: formatUnknown(step), fields: [] };
}

function applyStepBody(target, step) {
  const body = stepBodyFrom(step);
  target.fields = body.fields;
  target.value = body.value;
}

function applyModifiedStepBody(target, headStep, modification) {
  target.fields = [];
  target.value = undefined;
  if (!isRecord(headStep)) {
    const change = modification.fields?.[0];
    if (change === undefined) {
      target.value = formatUnknown(headStep);
      return;
    }
    target.fields = [
      {
        label: expectedDisplayLabel(change.field),
        changed: true,
        old: has(change, 'from') ? [formatUnknown(change.from)] : [],
        new: has(change, 'to') ? [formatUnknown(change.to)] : [],
        value: '',
      },
    ];
    return;
  }
  const changeByField = new Map();
  for (const change of modification.fields ?? []) changeByField.set(change.field, change);
  const keys = [
    'action',
    'expect',
    'note',
    ...Object.keys(headStep).filter((key) => !['action', 'expect', 'note'].includes(key)),
  ];
  for (const field of changeByField.keys()) {
    if (field !== '' && !keys.includes(field)) keys.push(field);
  }
  for (const key of keys) {
    const change = changeByField.get(key);
    if (change !== undefined) {
      target.fields.push({
        label: expectedDisplayLabel(key),
        changed: true,
        old: has(change, 'from') ? [formatUnknown(change.from)] : [],
        new: has(change, 'to') ? [formatUnknown(change.to)] : [],
        value: '',
      });
      continue;
    }
    if (headStep[key] === undefined) continue;
    target.fields.push({
      label: expectedDisplayLabel(key),
      changed: false,
      old: [],
      new: [],
      value: formatUnknown(headStep[key]),
    });
  }
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const totalChecks = sections.reduce((sum, section) => sum + section.checks, 0);
const allFailures = sections.flatMap((section) =>
  section.failures.map((failure) => ({
    section: section.name,
    message: typeof failure === 'string' ? failure : failure.message,
    context: typeof failure === 'string' ? undefined : failure.context,
  })),
);
const summary = {
  checks: totalChecks,
  failures: allFailures.length,
  casesChecked: data.cases?.length ?? 0,
  casesPassed: data.summaryCounts?.casesPassed ?? 0,
  rangesChecked: Object.keys(EXPECTED_RANGES).filter((spec) => apiRanges[spec] !== undefined).length,
  oldValueElements: data.summaryCounts?.oldValueTotal ?? 0,
  markers: data.summaryCounts?.markerTotal ?? 0,
};

const report = {
  schema: 'testx/diff-review-consistency@1',
  generatedAt: new Date().toISOString(),
  range: data.range,
  summary,
  sections: sections.map((section) => ({
    name: section.name,
    checks: section.checks,
    failed: section.failures.length,
  })),
  failures: allFailures,
};

const md = [
  '# Diff review consistency check',
  '',
  `- Data: \`${dataPath}\``,
  `- Range: \`${data.range}\``,
  `- Captured cases: ${summary.casesChecked} (passed: ${summary.casesPassed})`,
  `- Preset ranges checked: ${summary.rangesChecked}`,
  `- Old-value elements verified for strikethrough: ${summary.oldValueElements}`,
  `- Old/new markers verified: ${summary.markers}`,
  `- Checks: ${summary.checks}, failures: ${summary.failures}`,
  '',
  '## Sections',
  '',
  '| Section | Checks | Failures |',
  '| ------- | ------ | -------- |',
  ...sections.map((section) => `| ${section.name} | ${section.checks} | ${section.failures.length} |`),
  '',
  '## Failures',
  '',
];
if (allFailures.length === 0) {
  md.push('None. The semantic diff API data and the rendered diff review view are consistent.');
} else {
  for (const failure of allFailures) {
    md.push(`- [${failure.section}] ${failure.message}`);
    if (failure.context !== undefined) {
      md.push(`  \`\`\`json\n  ${JSON.stringify(failure.context)}`);
      md.push('  ```');
    }
  }
}
md.push('');

writeFileSync(join(outDir, 'consistency.json'), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(join(outDir, 'consistency.md'), `${md.join('\n')}\n`);

console.log(
  `Consistency: ${summary.checks} checks, ${summary.failures} failures, ${summary.casesPassed}/${summary.casesChecked} cases passed, ${summary.rangesChecked} ranges, ${summary.oldValueElements} old-value elements, ${summary.markers} markers`,
);
if (allFailures.length > 0) {
  for (const failure of allFailures.slice(0, 20)) console.error(`- [${failure.section}] ${failure.message}`);
  if (allFailures.length > 20) console.error(`... and ${allFailures.length - 20} more; see consistency.md`);
  process.exit(1);
}
