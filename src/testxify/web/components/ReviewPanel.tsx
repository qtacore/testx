import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import {
  buildChangeTree,
  CHANGE_KIND_CLASS,
  CHANGE_KIND_LABEL_KEY,
  collectChanges,
  collectDirMetaChanges,
  dirSelectionKey,
  findTreeDirectory,
  parseDirSelectionKey,
  type ChangeKind,
} from '../diff.ts';
import { ChevronDownIcon } from '../icons.tsx';
import type { DiffResponse, DiffState, RepoIndex } from '../types.ts';
import { DiffCaseTree } from './DiffCaseTree.tsx';
import { ErrorCard } from './ErrorCard.tsx';
import { LoadingState } from './LoadingState.tsx';

const SUMMARY_KINDS: readonly ChangeKind[] = ['added', 'modified', 'removed', 'formatOnly'];

const RANGE_PRESETS = [
  { range: 'HEAD..WORKTREE', labelKey: 'diff.form.presets.uncommitted' },
  { range: 'HEAD..INDEX', labelKey: 'diff.form.presets.staged' },
  { range: 'INDEX..WORKTREE', labelKey: 'diff.form.presets.unstaged' },
  { range: 'HEAD~1..HEAD', labelKey: 'diff.form.presets.lastCommit' },
] as const;

interface ReviewPanelProps {
  index: RepoIndex | null;
  range: string;
  onRangeChange: (value: string) => void;
  onSubmit: () => void;
  onSelectRange: (range: string) => void;
  state: DiffState;
  activeKind: ChangeKind | null;
  onActiveKindChange: (kind: ChangeKind | null) => void;
  selectedKey: string | null;
  onSelectKey: (key: string) => void;
}

export function ReviewPanel({
  index,
  range,
  onRangeChange,
  onSubmit,
  onSelectRange,
  state,
  activeKind,
  onActiveKindChange,
  selectedKey,
  onSelectKey,
}: ReviewPanelProps) {
  const { t } = useTranslation();
  const [presetsOpen, setPresetsOpen] = useState(false);
  const rangeRowRef = useRef<HTMLDivElement>(null);
  const presetMenuId = useId();
  const payload: DiffResponse | null = state.status === 'loaded' && state.payload.ok !== false ? state.payload : null;
  const changes = useMemo(() => (payload === null ? [] : collectChanges(payload)), [payload]);
  const dirMetas = useMemo(() => (payload === null ? [] : collectDirMetaChanges(payload)), [payload]);
  const counts: Record<ChangeKind, number> = {
    added: payload?.added?.length ?? 0,
    modified: payload?.modified?.length ?? 0,
    removed: payload?.removed?.length ?? 0,
    formatOnly: payload?.formatOnly?.length ?? 0,
  };
  const visibleChanges = useMemo(
    () => (activeKind === null ? changes : changes.filter((change) => change.kind === activeKind)),
    [changes, activeKind],
  );
  const visibleDirMetas = useMemo(
    () => (activeKind === null ? dirMetas : dirMetas.filter((meta) => meta.kind === activeKind)),
    [dirMetas, activeKind],
  );
  const tree = useMemo(
    () => buildChangeTree(visibleChanges, index, visibleDirMetas),
    [visibleChanges, index, visibleDirMetas],
  );
  const selected = visibleChanges.find((change) => change.key === selectedKey) ?? visibleChanges[0] ?? null;
  const selectedDirPath = parseDirSelectionKey(selectedKey);
  const selectedDir = selectedDirPath === null ? null : findTreeDirectory(tree, selectedDirPath);
  const selectedDirMeta = visibleDirMetas.find((meta) => meta.key === selectedKey) ?? null;
  const effectiveSelectedKey =
    selectedDir !== null
      ? dirSelectionKey(selectedDir.path)
      : selectedDirMeta !== null
        ? selectedDirMeta.key
        : (selected?.key ?? null);
  const hasChanges = changes.length > 0 || dirMetas.length > 0;
  const trimmedRange = range.trim();

  useEffect(() => {
    if (!presetsOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (rangeRowRef.current?.contains(event.target as Node)) return;
      setPresetsOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPresetsOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [presetsOpen]);

  const failed = state.status === 'error' || (state.status === 'loaded' && state.payload.ok === false);
  const footerTone = failed ? 'is-error' : payload !== null ? 'is-ready' : 'is-pending';
  const footerText = failed
    ? t('diff.error.failed')
    : payload !== null
      ? `${payload.base} .. ${payload.head}`
      : t('diff.loading');
  const footerTitle =
    payload !== null ? t('diff.resolvedRange', { base: payload.base, head: payload.head }) : undefined;

  return (
    <>
      <form
        className="diff-form"
        onSubmit={(event) => {
          event.preventDefault();
          setPresetsOpen(false);
          onSubmit();
        }}
      >
        <label htmlFor="diff-range">{t('diff.form.rangeLabel')}</label>
        <div className="diff-range-row" ref={rangeRowRef}>
          <div className="diff-range-combo">
            <input
              id="diff-range"
              name="range"
              value={range}
              onChange={(event) => onRangeChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  setPresetsOpen(true);
                }
              }}
              placeholder="main..HEAD"
              spellCheck={false}
              autoComplete="off"
              role="combobox"
              aria-expanded={presetsOpen}
              aria-controls={presetMenuId}
              aria-haspopup="listbox"
              aria-autocomplete="list"
            />
            <button
              className="diff-range-toggle"
              type="button"
              title={t('diff.form.presetsLabel')}
              aria-label={t('diff.form.presetsLabel')}
              aria-haspopup="listbox"
              aria-expanded={presetsOpen}
              aria-controls={presetMenuId}
              onClick={() => setPresetsOpen((previous) => !previous)}
            >
              <ChevronDownIcon className="diff-range-chevron" />
            </button>
          </div>
          <button className="primary-button" type="submit">
            {t('diff.form.submit')}
          </button>
          {presetsOpen && (
            <div className="diff-range-menu" id={presetMenuId} role="listbox" aria-label={t('diff.form.presetsLabel')}>
              {RANGE_PRESETS.map((preset) => {
                const isSelected = trimmedRange === preset.range;
                return (
                  <button
                    key={preset.range}
                    className={`diff-range-option${isSelected ? ' is-selected' : ''}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      setPresetsOpen(false);
                      onSelectRange(preset.range);
                    }}
                  >
                    <span className="diff-range-option-label">{t(preset.labelKey)}</span>
                    <code className="diff-range-option-range">{preset.range}</code>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <p className="hint">
          <Trans i18nKey="diff.form.hint" components={{ code: <code /> }} />
        </p>
      </form>

      {payload !== null && hasChanges ? (
        <>
          <div className="diff-summary review-panel-summary" role="group" aria-label={t('diff.summaryFilterLabel')}>
            {SUMMARY_KINDS.map((kind) => {
              const isActive = activeKind === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  className={`summary-card ${CHANGE_KIND_CLASS[kind]}${isActive ? ' is-selected' : ''}`}
                  aria-pressed={isActive}
                  onClick={() => onActiveKindChange(isActive ? null : kind)}
                >
                  <span className="summary-label">{t(CHANGE_KIND_LABEL_KEY[kind])}</span>
                  <span className="summary-value">{counts[kind]}</span>
                </button>
              );
            })}
            {dirMetas.length > 0 && (
              <div className="summary-card is-dirmeta" aria-label={t('diff.dirMeta.title')}>
                <span className="summary-label">{t('diff.dirMeta.title')}</span>
                <span className="summary-value">{dirMetas.length}</span>
              </div>
            )}
          </div>
          <div className="diff-pane-header">
            <span className="diff-pane-title">{t('diff.tree.title')}</span>
            <span className="section-count">{visibleChanges.length + visibleDirMetas.length}</span>
            {activeKind !== null && (
              <button className="text-button diff-pane-clear" type="button" onClick={() => onActiveKindChange(null)}>
                {t('diff.tree.clearFilter')}
              </button>
            )}
          </div>
          <section className="diff-tree-pane" aria-label={t('diff.tree.label')}>
            <DiffCaseTree
              changes={visibleChanges}
              dirMetas={visibleDirMetas}
              index={index}
              selectedKey={effectiveSelectedKey}
              onSelect={onSelectKey}
            />
          </section>
        </>
      ) : (
        <div className="panel-message">
          {state.status === 'error' ? (
            <ErrorCard title={t('diff.error.title')} message={state.message} />
          ) : state.status === 'loaded' && state.payload.ok === false ? (
            <ErrorCard title={t('diff.error.title')} message={state.payload.error || t('diff.error.failed')} />
          ) : state.status === 'loaded' ? (
            <div className="diff-empty panel-empty">
              <strong>{t('diff.empty.title')}</strong>
              <span>{t('diff.empty.description')}</span>
            </div>
          ) : (
            <LoadingState label={t('diff.loading')} />
          )}
        </div>
      )}

      <footer className="panel-footer" title={footerTitle}>
        <span className={`footer-dot ${footerTone}`} aria-hidden="true" />
        <span className="load-status" role="status" aria-live="polite">
          {footerText}
        </span>
      </footer>
    </>
  );
}
