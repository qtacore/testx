import { useMemo, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { CHANGE_KIND_CLASS, CHANGE_KIND_LABEL_KEY, collectChanges, type ChangeKind } from '../diff.ts';
import type { DiffResponse, DiffState, RepoIndex } from '../types.ts';
import { CaseDiffView } from './CaseDiffView.tsx';
import { DiffCaseTree } from './DiffCaseTree.tsx';
import { ErrorCard } from './ErrorCard.tsx';
import { LoadingState } from './LoadingState.tsx';

const SUMMARY_KINDS: readonly ChangeKind[] = ['added', 'modified', 'removed', 'formatOnly'];

interface DiffReviewProps {
  index: RepoIndex | null;
  range: string;
  onRangeChange: (value: string) => void;
  onSubmit: () => void;
  state: DiffState;
}

function DiffView({ payload, index }: { payload: DiffResponse; index: RepoIndex | null }) {
  const { t } = useTranslation();
  const [activeKind, setActiveKind] = useState<ChangeKind | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const changes = useMemo(() => collectChanges(payload), [payload]);
  const counts: Record<ChangeKind, number> = {
    added: (payload.added ?? []).length,
    modified: (payload.modified ?? []).length,
    removed: (payload.removed ?? []).length,
    formatOnly: (payload.formatOnly ?? []).length,
  };
  const visibleChanges = useMemo(
    () => (activeKind === null ? changes : changes.filter((change) => change.kind === activeKind)),
    [changes, activeKind],
  );
  const selected = visibleChanges.find((change) => change.key === selectedKey) ?? visibleChanges[0] ?? null;

  return (
    <div className="diff-result">
      <div className="diff-summary" role="group" aria-label={t('diff.summaryFilterLabel')}>
        {SUMMARY_KINDS.map((kind) => {
          const isActive = activeKind === kind;
          return (
            <button
              key={kind}
              type="button"
              className={`summary-card ${CHANGE_KIND_CLASS[kind]}${isActive ? ' is-selected' : ''}`}
              aria-pressed={isActive}
              onClick={() => setActiveKind(isActive ? null : kind)}
            >
              <span className="summary-label">{t(CHANGE_KIND_LABEL_KEY[kind])}</span>
              <span className="summary-value">{counts[kind]}</span>
            </button>
          );
        })}
      </div>
      <p className="diff-range-note">{t('diff.resolvedRange', { base: payload.base, head: payload.head })}</p>

      {changes.length === 0 ? (
        <div className="diff-empty">
          <strong>{t('diff.empty.title')}</strong>
          <span>{t('diff.empty.description')}</span>
        </div>
      ) : (
        <div className="diff-workspace">
          <aside className="diff-tree-pane" aria-label={t('diff.tree.label')}>
            <div className="diff-pane-header">
              <span className="diff-pane-title">{t('diff.tree.title')}</span>
              <span className="section-count">{visibleChanges.length}</span>
              {activeKind !== null && (
                <button className="text-button diff-pane-clear" type="button" onClick={() => setActiveKind(null)}>
                  {t('diff.tree.clearFilter')}
                </button>
              )}
            </div>
            <DiffCaseTree
              changes={visibleChanges}
              index={index}
              selectedKey={selected?.key ?? null}
              onSelect={setSelectedKey}
            />
          </aside>
          <section className="diff-detail-pane" aria-label={t('diff.detail.label')}>
            {selected !== null ? (
              <CaseDiffView key={selected.key} item={selected} />
            ) : (
              <div className="diff-detail-empty">{t('diff.tree.noMatches')}</div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

export function DiffReview({ index, range, onRangeChange, onSubmit, state }: DiffReviewProps) {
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
          <DiffView payload={state.payload} index={index} />
        ))}
    </>
  );
}
