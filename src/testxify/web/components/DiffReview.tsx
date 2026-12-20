import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { collectChanges, type ChangeKind } from '../diff.ts';
import { ChevronLeftIcon, ChevronRightIcon } from '../icons.tsx';
import type { DiffState } from '../types.ts';
import { CaseDiffView } from './CaseDiffView.tsx';
import { ErrorCard } from './ErrorCard.tsx';
import { LoadingState } from './LoadingState.tsx';

interface DiffReviewProps {
  activeKind: ChangeKind | null;
  selectedKey: string | null;
  onSelectKey: (key: string) => void;
  state: DiffState;
}

export function DiffReview({ activeKind, selectedKey, onSelectKey, state }: DiffReviewProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const payload = state.status === 'loaded' && state.payload.ok !== false ? state.payload : null;
  const changes = useMemo(() => (payload === null ? [] : collectChanges(payload)), [payload]);
  const visibleChanges = useMemo(
    () => (activeKind === null ? changes : changes.filter((change) => change.kind === activeKind)),
    [changes, activeKind],
  );
  const selected = visibleChanges.find((change) => change.key === selectedKey) ?? visibleChanges[0] ?? null;
  const selectedId = selected?.key ?? null;

  useEffect(() => {
    if (selectedId === null) return;
    const main = containerRef.current?.closest('.main');
    if (main instanceof HTMLElement) main.scrollTo({ top: 0 });
  }, [selectedId]);

  if (state.status === 'idle' || state.status === 'loading') {
    return <LoadingState label={t('diff.loading')} />;
  }
  if (state.status === 'error') {
    return <ErrorCard title={t('diff.error.title')} message={state.message} />;
  }
  if (state.payload.ok === false) {
    return <ErrorCard title={t('diff.error.title')} message={state.payload.error || t('diff.error.failed')} />;
  }

  if (changes.length === 0) {
    return (
      <div className="diff-empty" ref={containerRef}>
        <strong>{t('diff.empty.title')}</strong>
        <span>{t('diff.empty.description')}</span>
      </div>
    );
  }
  if (selected === null) {
    return <div className="diff-detail-empty">{t('diff.tree.noMatches')}</div>;
  }

  const count = visibleChanges.length;
  const position = visibleChanges.findIndex((change) => change.key === selected.key);
  const previous = visibleChanges[(position - 1 + count) % count];
  const next = visibleChanges[(position + 1) % count];

  return (
    <div className="diff-detail" ref={containerRef}>
      <div className="diff-detail-toolbar">
        <p className="diff-range-note">
          {t('diff.resolvedRange', { base: state.payload.base, head: state.payload.head })}
        </p>
        {count > 1 && previous !== undefined && next !== undefined && (
          <div className="diff-detail-nav">
            <span className="diff-nav-count">
              {position + 1} / {count}
            </span>
            <button
              className="icon-button"
              type="button"
              title={t('diff.detail.prev')}
              aria-label={t('diff.detail.prev')}
              onClick={() => onSelectKey(previous.key)}
            >
              <ChevronLeftIcon className="icon-button-glyph" />
            </button>
            <button
              className="icon-button"
              type="button"
              title={t('diff.detail.next')}
              aria-label={t('diff.detail.next')}
              onClick={() => onSelectKey(next.key)}
            >
              <ChevronRightIcon className="icon-button-glyph" />
            </button>
          </div>
        )}
      </div>
      <CaseDiffView key={selected.key} item={selected} />
    </div>
  );
}
