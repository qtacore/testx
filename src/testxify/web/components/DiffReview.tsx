import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { formatInlineValue, stepSummary } from '../format.ts';
import type { CaseDiff, CaseRef, DiffResponse, DiffState } from '../types.ts';
import { ErrorCard } from './ErrorCard.tsx';
import { LoadingState } from './LoadingState.tsx';

interface DiffReviewProps {
  range: string;
  onRangeChange: (value: string) => void;
  onSubmit: () => void;
  state: DiffState;
}

function CoveragePanel({
  title,
  items,
  variant,
  emptyText,
}: {
  title: string;
  items: readonly CaseRef[];
  variant: 'is-added' | 'is-removed';
  emptyText: string;
}) {
  return (
    <div className={`coverage-panel ${variant}`}>
      <h3>
        {title} <span className="section-count">{items.length}</span>
      </h3>
      {items.length === 0 ? (
        <div className="coverage-empty">{emptyText}</div>
      ) : (
        <ul className="coverage-list">
          {items.map((item) => (
            <li key={item.file} className="coverage-item">
              <span className="file">{item.file}</span>
              {typeof item.id === 'string' && <span className="case-id">{item.id}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ChangeRow({ label, from, to }: { label: string; from: unknown; to: unknown }) {
  return (
    <li className="change-row">
      <span className="change-label">{label}</span>
      <span className="change-value is-removed">{formatInlineValue(from)}</span>
      <span className="change-arrow" aria-hidden="true">
        →
      </span>
      <span className="change-value is-added">{formatInlineValue(to)}</span>
    </li>
  );
}

function CaseDiffCard({ change }: { change: CaseDiff }) {
  const { t } = useTranslation();
  const rows: ReactNode[] = [];

  for (const [index, field] of (change.fields ?? []).entries()) {
    rows.push(
      <ChangeRow
        key={`field-${index}-${field.field}`}
        label={t('diff.change.field', { field: field.field })}
        from={field.from}
        to={field.to}
      />,
    );
  }

  const tagsAdded = change.tags?.added ?? [];
  const tagsRemoved = change.tags?.removed ?? [];
  if (tagsAdded.length > 0 || tagsRemoved.length > 0) {
    rows.push(
      <li key="tags" className="change-row">
        <span className="change-label">{t('diff.change.tags')}</span>
        <span className="tag-diff">
          {tagsAdded.map((tag) => (
            <span key={`added-${tag}`} className="tag-delta is-added">
              +{tag}
            </span>
          ))}
          {tagsRemoved.map((tag) => (
            <span key={`removed-${tag}`} className="tag-delta is-removed">
              -{tag}
            </span>
          ))}
        </span>
      </li>,
    );
  }

  for (const [index, step] of (change.steps ?? []).entries()) {
    switch (step.op) {
      case 'added':
        rows.push(
          <li key={`step-${index}`} className="change-row">
            <span className="change-label">{t('diff.change.stepAdded', { index: step.index + 1 })}</span>
            <span className="change-value is-added">{stepSummary(step.step)}</span>
          </li>,
        );
        break;
      case 'removed':
        rows.push(
          <li key={`step-${index}`} className="change-row">
            <span className="change-label">{t('diff.change.stepRemoved', { index: step.index + 1 })}</span>
            <span className="change-value is-removed">{stepSummary(step.step)}</span>
          </li>,
        );
        break;
      case 'modified':
        for (const [fieldIndex, field] of (step.fields ?? []).entries()) {
          rows.push(
            <ChangeRow
              key={`step-${index}-field-${fieldIndex}`}
              label={t('diff.change.stepField', {
                index: step.index + 1,
                field: field.field || t('diff.change.value'),
              })}
              from={field.from}
              to={field.to}
            />,
          );
        }
        break;
      case 'reordered':
        rows.push(
          <li key={`step-${index}`} className="change-row">
            <span className="change-label">{t('diff.change.stepReordered')}</span>
            <span className="change-value is-removed">{t('diff.change.step', { index: step.fromIndex + 1 })}</span>
            <span className="change-arrow" aria-hidden="true">
              →
            </span>
            <span className="change-value is-added">{t('diff.change.step', { index: step.toIndex + 1 })}</span>
          </li>,
        );
        break;
      default:
        rows.push(
          <li key={`step-${index}`} className="change-row">
            <span className="change-label">{t('diff.change.stepChange')}</span>
            <span className="change-value">{formatInlineValue(step)}</span>
          </li>,
        );
        break;
    }
  }

  return (
    <div className="change-card">
      <div className="change-header">
        <span className="change-file">{change.file}</span>
        {typeof change.id === 'string' && <span className="change-id">{change.id}</span>}
        {typeof change.fromFile === 'string' && (
          <span className="moved-note">{t('diff.change.movedFrom', { file: change.fromFile })}</span>
        )}
      </div>
      <ul className="change-list">
        {rows.length > 0 ? rows : <li className="change-row">{t('diff.change.noFields')}</li>}
      </ul>
    </div>
  );
}

function DiffView({ payload }: { payload: DiffResponse }) {
  const { t } = useTranslation();
  const added = payload.added ?? [];
  const removed = payload.removed ?? [];
  const modified = payload.modified ?? [];
  const formatOnly = payload.formatOnly ?? [];
  const hasChanges = added.length + removed.length + modified.length + formatOnly.length > 0;

  const summaryItems: { label: string; value: number; variant: string }[] = [
    { label: t('diff.summary.added'), value: added.length, variant: 'is-added' },
    { label: t('diff.summary.removed'), value: removed.length, variant: 'is-removed' },
    { label: t('diff.summary.modified'), value: modified.length, variant: 'is-modified' },
    { label: t('diff.summary.formatOnly'), value: formatOnly.length, variant: 'is-format' },
  ];

  return (
    <div className="diff-result">
      <div className="diff-summary">
        {summaryItems.map((item) => (
          <div key={item.variant} className={`summary-card ${item.variant}`}>
            <span className="summary-label">{item.label}</span>
            <span className="summary-value">{item.value}</span>
          </div>
        ))}
      </div>
      <p className="diff-range-note">{t('diff.resolvedRange', { base: payload.base, head: payload.head })}</p>

      {!hasChanges ? (
        <div className="diff-empty">
          <strong>{t('diff.empty.title')}</strong>
          <span>{t('diff.empty.description')}</span>
        </div>
      ) : (
        <>
          <section className="review-section">
            <h2>{t('diff.coverage.title')}</h2>
            <div className="coverage-grid">
              <CoveragePanel
                title={t('diff.summary.added')}
                items={added}
                variant="is-added"
                emptyText={t('diff.coverage.noAdded')}
              />
              <CoveragePanel
                title={t('diff.summary.removed')}
                items={removed}
                variant="is-removed"
                emptyText={t('diff.coverage.noRemoved')}
              />
            </div>
          </section>

          <section className="review-section">
            <h2>
              {t('diff.modified.title')} <span className="section-count">{modified.length}</span>
            </h2>
            {modified.length === 0 ? (
              <p className="coverage-empty">{t('diff.modified.empty')}</p>
            ) : (
              <div className="change-stack">
                {modified.map((change) => (
                  <CaseDiffCard key={`${change.file}-${change.id ?? ''}`} change={change} />
                ))}
              </div>
            )}
          </section>

          <section className="review-section">
            <h2>
              {t('diff.formatOnly.title')} <span className="section-count">{formatOnly.length}</span>
            </h2>
            {formatOnly.length === 0 ? (
              <p className="coverage-empty">{t('diff.formatOnly.empty')}</p>
            ) : (
              <>
                <p className="format-only-note">{t('diff.formatOnly.note')}</p>
                <ul className="plain-list">
                  {formatOnly.map((item) => (
                    <li key={item.file} className="coverage-item">
                      <span className="file">{item.file}</span>
                      {typeof item.id === 'string' && <span className="case-id">{item.id}</span>}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export function DiffReview({ range, onRangeChange, onSubmit, state }: DiffReviewProps) {
  const { t } = useTranslation();
  return (
    <>
      <form
        className="diff-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <label htmlFor="diff-range">{t('diff.form.rangeLabel')}</label>
        <div className="diff-range-row">
          <input
            id="diff-range"
            name="range"
            value={range}
            onChange={(event) => onRangeChange(event.target.value)}
            placeholder="HEAD~1..HEAD"
            spellCheck={false}
            autoComplete="off"
          />
          <button className="primary-button" type="submit">
            {t('diff.form.submit')}
          </button>
        </div>
        <p className="hint">
          <Trans i18nKey="diff.form.hint" components={{ code: <code /> }} />
        </p>
      </form>

      {state.status === 'idle' && <LoadingState label={t('diff.loading')} />}
      {state.status === 'loading' && <LoadingState label={t('diff.loading')} />}
      {state.status === 'error' && <ErrorCard title={t('diff.error.title')} message={state.message} />}
      {state.status === 'loaded' &&
        (state.payload.ok === false ? (
          <ErrorCard title={t('diff.error.title')} message={state.payload.error || t('diff.error.failed')} />
        ) : (
          <DiffView payload={state.payload} />
        ))}
    </>
  );
}
