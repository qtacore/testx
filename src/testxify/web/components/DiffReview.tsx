import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildChangeTree,
  collectChanges,
  collectDirMetaChanges,
  findTreeDirectory,
  parseDirSelectionKey,
  type ChangeKind,
  type ChangedCase,
  type ChangedDirMeta,
} from '../diff.ts';
import { ChevronLeftIcon, ChevronRightIcon } from '../icons.tsx';
import { useOptionalReview } from '../review-context.tsx';
import type { DiffState, RepoIndex } from '../types.ts';
import { CaseDiffView } from './CaseDiffView.tsx';
import { DirectoryDiffView, DirMetaDiffView } from './DirectoryDiffView.tsx';
import { ErrorCard } from './ErrorCard.tsx';
import { LoadingState } from './LoadingState.tsx';

interface DiffReviewProps {
  index: RepoIndex | null;
  activeKind: ChangeKind | null;
  selectedKey: string | null;
  onSelectKey: (key: string) => void;
  state: DiffState;
}

type ReviewEntry =
  { key: string; type: 'case'; change: ChangedCase } | { key: string; type: 'dirMeta'; meta: ChangedDirMeta };

export function DiffReview({ index, activeKind, selectedKey, onSelectKey, state }: DiffReviewProps) {
  const { t } = useTranslation();
  const review = useOptionalReview();
  const containerRef = useRef<HTMLDivElement>(null);
  const payload = state.status === 'loaded' && state.payload.ok !== false ? state.payload : null;
  const changes = useMemo(() => (payload === null ? [] : collectChanges(payload)), [payload]);
  const dirMetas = useMemo(() => (payload === null ? [] : collectDirMetaChanges(payload)), [payload]);
  const visibleChanges = useMemo(
    () => (activeKind === null ? changes : changes.filter((change) => change.kind === activeKind)),
    [changes, activeKind],
  );
  const visibleDirMetas = useMemo(
    () => (activeKind === null ? dirMetas : dirMetas.filter((meta) => meta.kind === activeKind)),
    [dirMetas, activeKind],
  );
  const entries = useMemo<ReviewEntry[]>(
    () => [
      ...visibleChanges.map((change): ReviewEntry => ({ key: change.key, type: 'case', change })),
      ...visibleDirMetas.map((meta): ReviewEntry => ({ key: meta.key, type: 'dirMeta', meta })),
    ],
    [visibleChanges, visibleDirMetas],
  );
  const tree = useMemo(
    () => buildChangeTree(visibleChanges, index, visibleDirMetas),
    [visibleChanges, index, visibleDirMetas],
  );
  const selectedDirPath = parseDirSelectionKey(selectedKey);
  const selectedDir = selectedDirPath === null ? null : findTreeDirectory(tree, selectedDirPath);
  const selectedDirMeta =
    selectedDir === null ? (visibleDirMetas.find((meta) => meta.key === selectedKey) ?? null) : null;
  const selectedChange =
    selectedDir === null && selectedDirMeta === null
      ? (visibleChanges.find((change) => change.key === selectedKey) ?? visibleChanges[0] ?? null)
      : null;
  const selectedEntryKey =
    selectedDir !== null ? null : selectedDirMeta !== null ? selectedDirMeta.key : (selectedChange?.key ?? null);
  const selectedId = selectedEntryKey ?? (selectedDir === null ? null : `dir:${selectedDir.path}`);
  const closeOverlay = review?.closeOverlay;

  useEffect(() => {
    if (selectedId === null) return;
    const main = containerRef.current?.closest('.main');
    if (main instanceof HTMLElement) main.scrollTo({ top: 0 });
  }, [selectedId]);

  useEffect(() => {
    if (selectedId === null || closeOverlay === undefined) return;
    closeOverlay();
  }, [selectedId, closeOverlay]);

  if (state.status === 'idle' || state.status === 'loading') {
    return <LoadingState label={t('diff.loading')} />;
  }
  if (state.status === 'error') {
    return <ErrorCard title={t('diff.error.title')} message={state.message} />;
  }
  if (state.payload.ok === false) {
    return <ErrorCard title={t('diff.error.title')} message={state.payload.error || t('diff.error.failed')} />;
  }

  if (changes.length === 0 && dirMetas.length === 0) {
    return (
      <div className="diff-empty" ref={containerRef}>
        <strong>{t('diff.empty.title')}</strong>
        <span>{t('diff.empty.description')}</span>
      </div>
    );
  }
  if (entries.length === 0 && selectedDir === null) {
    return <div className="diff-detail-empty">{t('diff.tree.noMatches')}</div>;
  }

  const count = entries.length;
  const position = selectedEntryKey === null ? -1 : entries.findIndex((entry) => entry.key === selectedEntryKey);
  const previous = position === -1 ? undefined : entries[(position - 1 + count) % count];
  const next = position === -1 ? undefined : entries[(position + 1) % count];

  return (
    <div className="diff-detail" ref={containerRef}>
      <div className="diff-detail-toolbar">
        <div className="diff-range-group">
          <p className="diff-range-note">
            {t('diff.resolvedRange', { base: state.payload.base, head: state.payload.head })}
          </p>
          {review?.enabled === true && <span className="diff-comment-hint">{t('review.region.hint')}</span>}
        </div>
        {selectedDir === null && count > 1 && previous !== undefined && next !== undefined && (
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
      {selectedDir !== null ? (
        <DirectoryDiffView key={`dir:${selectedDir.path}`} dir={selectedDir} index={index} />
      ) : selectedDirMeta !== null ? (
        <DirMetaDiffView key={selectedDirMeta.key} meta={selectedDirMeta} />
      ) : selectedChange !== null ? (
        <CaseDiffView key={selectedChange.key} item={selectedChange} />
      ) : null}
    </div>
  );
}
