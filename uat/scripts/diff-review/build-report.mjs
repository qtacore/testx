#!/usr/bin/env node
/**
 * Builds a static HTML evidence report from `data.json` (capture.mjs) and
 * `consistency.json` (check.mjs). The report is a visual contact sheet for the
 * agent's UAT report; it does not decide verdicts by itself.
 *
 * Usage:
 *   node uat/scripts/diff-review/build-report.mjs \
 *     --data=<evidence-dir>/data.json [--consistency=<evidence-dir>/consistency.json] [--out=<evidence-dir>]
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    data: { type: 'string' },
    consistency: { type: 'string' },
    out: { type: 'string' },
  },
});

if (values.data === undefined || values.data.trim() === '') {
  console.error('missing required option: --data=<data.json>');
  process.exit(2);
}

const dataPath = resolve(values.data);
const dataDir = dirname(dataPath);
const consistencyPath = resolve(values.consistency ?? join(dataDir, 'consistency.json'));
const outDir = resolve(values.out ?? dataDir);
const data = JSON.parse(readFileSync(dataPath, 'utf8'));
const consistency = existsSync(consistencyPath) ? JSON.parse(readFileSync(consistencyPath, 'utf8')) : null;

const escapeHtml = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const KIND_META = {
  added: { label: 'Added', className: 'kind-added' },
  removed: { label: 'Removed', className: 'kind-removed' },
  modified: { label: 'Modified', className: 'kind-modified' },
  formatOnly: { label: 'Format-only', className: 'kind-format' },
};

const failures = consistency?.failures ?? [];
const casesForGroup = (groupId) => data.cases.filter((item) => item.group === groupId);
const caseFailures = (file) => failures.filter((failure) => failure.message.includes(file));

const rangeRows = Object.entries(data.apiRanges ?? {})
  .map(([spec, payload]) => {
    const ui = data.ranges?.[spec];
    const summary = payload.summary ?? {};
    return `
      <tr>
        <td><code>${escapeHtml(spec)}</code></td>
        <td>${summary.added ?? 0} / ${summary.modified ?? 0} / ${summary.removed ?? 0} / ${summary.formatOnly ?? 0}</td>
        <td>${ui ? `${ui.treeFiles?.length ?? 0} tree rows` : 'not captured'}</td>
        <td>${ui?.empty ? 'empty state shown' : ui ? 'changes shown' : 'n/a'}</td>
        <td>${ui?.screenshot ? `<a href="${escapeHtml(ui.screenshot)}">screenshot</a>` : ''}</td>
      </tr>`;
  })
  .join('');

const groupOptions = data.groups
  .map(
    (group) =>
      `<button type="button" class="filter-button" data-filter="${escapeHtml(group.id)}">${escapeHtml(group.title)} <span>${casesForGroup(group.id).length}</span></button>`,
  )
  .join('');

const sections = data.groups
  .map((group) => {
    const cards = casesForGroup(group.id)
      .map((item) => {
        const kind = KIND_META[item.kind] ?? { label: item.kind, className: 'kind-modified' };
        const itemFailures = caseFailures(item.file);
        const boxChips =
          item.boxes.length === 0
            ? '<span class="muted">No highlighted boxes</span>'
            : item.boxes.map((box) => `<span class="box-chip">${escapeHtml(box)}</span>`).join('');
        const failureBlock =
          itemFailures.length === 0
            ? ''
            : `<ul class="case-failures">${itemFailures.map((failure) => `<li>${escapeHtml(failure.message)}</li>`).join('')}</ul>`;
        return `
          <article class="case-card${itemFailures.length > 0 ? ' has-failure' : ''}" id="case-${String(item.index).padStart(2, '0')}" data-group="${escapeHtml(group.id)}">
            <header class="case-head">
              <div class="case-title">
                <span class="case-no">${String(item.index).padStart(2, '0')}</span>
                <div>
                  <h3><code>${escapeHtml(item.file)}</code></h3>
                  <p>${escapeHtml(item.note)}</p>
                </div>
              </div>
              <span class="kind-badge ${kind.className}">${escapeHtml(kind.label)}</span>
            </header>
            <div class="box-row">
              <span class="box-row-label">Red boxes (${item.boxes.length})</span>
              <div class="box-chips">${boxChips}</div>
            </div>
            ${failureBlock}
            <a class="shot-link" href="${escapeHtml(item.screenshot)}" target="_blank" rel="noopener">
              <img src="${escapeHtml(item.screenshot)}" alt="${escapeHtml(item.file)} diff view screenshot" loading="lazy" width="${item.viewport.width}" height="${item.viewport.height}" />
            </a>
            <div class="shot-meta">Screenshot ${item.viewport.width} x ${item.viewport.height} px</div>
          </article>`;
      })
      .join('\n');
    return `
      <section class="group-section" data-group="${escapeHtml(group.id)}">
        <div class="group-head">
          <div>
            <h2>${escapeHtml(group.title)}</h2>
            <p>${escapeHtml(group.description)}</p>
          </div>
          <span class="count-pill">${casesForGroup(group.id).length} cases</span>
        </div>
        ${cards}
      </section>`;
  })
  .join('\n');

const consistencySummary = consistency
  ? `<div class="summary-line ${consistency.summary.failures === 0 ? 'ok' : 'bad'}">
      <strong>${consistency.summary.failures === 0 ? 'Consistent' : 'Inconsistent'}</strong>:
      ${consistency.summary.checks} checks, ${consistency.summary.failures} failures,
      ${consistency.summary.casesPassed}/${consistency.summary.casesChecked} cases passed,
      ${consistency.summary.rangesChecked} ranges checked,
      ${consistency.summary.oldValueElements} old-value elements struck through,
      ${consistency.summary.markers} old/new markers.
    </div>`
  : '<p class="muted">No consistency.json found; run check.mjs after capture.mjs.</p>';

const failureList =
  failures.length === 0
    ? ''
    : `<details class="failures" open>
        <summary>Consistency failures (${failures.length})</summary>
        <ul>${failures.map((failure) => `<li><b>[${escapeHtml(failure.section)}]</b> ${escapeHtml(failure.message)}</li>`).join('')}</ul>
      </details>`;

const kindCounts = { added: 0, removed: 0, modified: 0, formatOnly: 0 };
for (const item of data.cases) kindCounts[item.kind] += 1;

const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>TestX diff review UAT evidence</title>
    <style>
      :root {
        --bg: #f4f6f9;
        --surface: #ffffff;
        --border: #e2e8f0;
        --text: #0f172a;
        --muted: #64748b;
        --red: #dc2626;
        --green: #059669;
        --blue: #1d4ed8;
        --shadow: 0 1px 2px rgba(15, 23, 42, 0.05), 0 8px 24px rgba(15, 23, 42, 0.04);
        --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        background: var(--bg);
        color: var(--text);
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        font-size: 14px;
        line-height: 1.55;
      }
      a { color: inherit; }
      code { font-family: var(--mono); font-size: 0.92em; }
      .hero { background: linear-gradient(135deg, #0f172a, #1e293b 60%, #172554); color: #f8fafc; padding: 32px; }
      .hero h1 { margin: 0 0 8px; font-size: 26px; }
      .hero p { margin: 0; max-width: 900px; color: #cbd5e1; }
      .meta-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; margin-top: 18px; }
      .meta-grid > div { border: 1px solid rgba(148, 163, 184, 0.28); background: rgba(15, 23, 42, 0.35); border-radius: 10px; padding: 10px 12px; }
      .meta-grid span { display: block; font-size: 11px; color: #94a3b8; }
      .layout { max-width: 1440px; margin: 0 auto; padding: 24px; display: flex; flex-direction: column; gap: 20px; }
      .panel, .group-section { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 20px; box-shadow: var(--shadow); }
      .panel h2, .group-head h2 { margin: 0 0 8px; font-size: 18px; }
      .muted { color: var(--muted); }
      .summary-line { padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); margin: 12px 0; }
      .summary-line.ok { background: #ecfdf5; border-color: #a7f3d0; color: #065f46; }
      .summary-line.bad { background: #fef2f2; border-color: #fecaca; color: #991b1b; }
      .failures { margin-top: 12px; background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 10px 12px; color: #991b1b; }
      .failures ul { margin: 8px 0 0; padding-left: 18px; }
      table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px; }
      th, td { border-bottom: 1px solid var(--border); padding: 6px 8px; text-align: left; }
      th { color: var(--muted); font-weight: 600; }
      .kind-stats { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
      .kind-badge, .kind-stat { font-size: 11px; font-weight: 700; border-radius: 999px; padding: 3px 9px; border: 1px solid transparent; }
      .kind-added { background: #d1fae5; color: #065f46; border-color: #a7f3d0; }
      .kind-modified { background: #dbeafe; color: #1e40af; border-color: #bfdbfe; }
      .kind-removed { background: #fee2e2; color: #991b1b; border-color: #fecaca; }
      .kind-format { background: #e2e8f0; color: #334155; border-color: #cbd5e1; }
      .filter-bar { display: flex; flex-wrap: wrap; gap: 8px; }
      .filter-button { border: 1px solid var(--border); background: var(--surface); color: #334155; border-radius: 999px; padding: 6px 12px; cursor: pointer; font-size: 12px; font-weight: 600; }
      .filter-button span { color: var(--muted); }
      .filter-button.is-active { background: var(--blue); border-color: var(--blue); color: #fff; }
      .filter-button.is-active span { color: #dbeafe; }
      .group-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; padding-bottom: 12px; border-bottom: 1px solid var(--border); }
      .group-head p { margin: 0; color: var(--muted); }
      .count-pill { background: #f1f5f9; border: 1px solid var(--border); border-radius: 999px; padding: 4px 10px; font-size: 12px; font-weight: 600; white-space: nowrap; }
      .group-section[hidden], .case-card[hidden] { display: none; }
      .case-card { border: 1px solid var(--border); border-radius: 12px; padding: 14px; margin-top: 14px; scroll-margin-top: 16px; }
      .case-card.has-failure { border-color: #fca5a5; }
      .case-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
      .case-title { display: flex; gap: 10px; align-items: flex-start; }
      .case-no { font-family: var(--mono); font-size: 12px; font-weight: 700; color: #fff; background: #0f172a; border-radius: 6px; padding: 3px 6px; }
      .case-title h3 { margin: 0; font-size: 14px; word-break: break-all; }
      .case-title p { margin: 3px 0 0; color: var(--muted); font-size: 12.5px; }
      .box-row { display: flex; gap: 8px; margin: 10px 0; padding: 8px 10px; background: #fff5f5; border: 1px solid #fecaca; border-radius: 8px; }
      .box-row-label { flex: none; font-size: 11px; font-weight: 700; color: #b91c1c; }
      .box-chips { display: flex; flex-wrap: wrap; gap: 5px; }
      .box-chip { font-size: 11px; background: #fff; color: #7f1d1d; border: 1px solid #fca5a5; border-radius: 5px; padding: 2px 6px; }
      .case-failures { margin: 8px 0; padding: 8px 10px 8px 24px; background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; color: #991b1b; font-size: 12.5px; }
      .shot-link { display: block; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: #f8fafc; }
      .shot-link img { display: block; width: 100%; height: auto; }
      .shot-meta { margin-top: 6px; color: var(--muted); font-size: 11.5px; text-align: right; }
      @media (max-width: 900px) { .layout { padding: 14px; } }
    </style>
  </head>
  <body>
    <header class="hero">
      <h1>TestX diff review UAT evidence</h1>
      <p>Captured from the generated diff fixture repository. Red boxes are review annotations injected by the capture script, not product styling. Locale is English (<code>?lang=en</code>).</p>
      <div class="meta-grid">
        <div><span>Range</span><strong>${escapeHtml(data.range)}</strong></div>
        <div><span>Captured cases</span><strong>${data.cases.length}</strong></div>
        <div><span>Fixture root</span><strong>${escapeHtml(data.fixtureRoot ?? 'n/a')}</strong></div>
        <div><span>Captured at</span><strong>${escapeHtml(data.capturedAt)}</strong></div>
      </div>
      <div class="kind-stats">
        <span class="kind-stat kind-added">Added ${kindCounts.added}</span>
        <span class="kind-stat kind-modified">Modified ${kindCounts.modified}</span>
        <span class="kind-stat kind-removed">Removed ${kindCounts.removed}</span>
        <span class="kind-stat kind-format">Format-only ${kindCounts.formatOnly}</span>
      </div>
    </header>
    <main class="layout">
      <section class="panel">
        <h2>Consistency check</h2>
        ${consistencySummary}
        ${failureList}
      </section>
      <section class="panel">
        <h2>Preset ranges</h2>
        <p class="muted">Counts are added / modified / removed / format-only.</p>
        <table>
          <thead><tr><th>Range</th><th>API summary</th><th>UI tree</th><th>State</th><th>Evidence</th></tr></thead>
          <tbody>${rangeRows}</tbody>
        </table>
      </section>
      <section class="panel">
        <h2>Filter cases</h2>
        <div class="filter-bar">
          <button type="button" class="filter-button is-active" data-filter="all">All <span>${data.cases.length}</span></button>
          ${groupOptions}
        </div>
      </section>
      ${sections}
    </main>
    <script>
      (() => {
        const buttons = [...document.querySelectorAll('.filter-button')];
        const cards = [...document.querySelectorAll('.case-card')];
        const sections = [...document.querySelectorAll('.group-section')];
        for (const button of buttons) {
          button.addEventListener('click', () => {
            const filter = button.dataset.filter;
            buttons.forEach((candidate) => candidate.classList.toggle('is-active', candidate === button));
            for (const card of cards) card.hidden = filter !== 'all' && card.dataset.group !== filter;
            for (const section of sections) section.hidden = filter !== 'all' && section.dataset.group !== filter;
          });
        }
      })();
    </script>
  </body>
</html>
`;

writeFileSync(join(outDir, 'report.html'), html);
console.log(
  `Wrote ${join(outDir, 'report.html')} (${data.cases.length} cases, ${failures.length} consistency failures)`,
);
