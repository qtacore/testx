import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildChangeTree,
  CHANGE_KIND_CLASS,
  CHANGE_KIND_LABEL_KEY,
  dirSelectionKey,
  getCaseTitle,
  type ChangedCase,
  type ChangedDirMeta,
  type ChangeKind,
  type DiffTreeDirectory,
} from '../diff.ts';
import { ChevronRightIcon } from '../icons.tsx';
import { caseAnchorFor, dirGroupAnchorFor, dirMetaGroupAnchorFor } from '../review-targets.ts';
import type { RepoIndex } from '../types.ts';
import { ReviewTrigger, useReviewAnchor } from './ReviewRegion.tsx';

const KIND_SHORT: Record<ChangeKind, string> = {
  added: 'A',
  modified: 'M',
  removed: 'D',
  formatOnly: 'F',
};

interface DiffCaseTreeProps {
  changes: readonly ChangedCase[];
  dirMetas: readonly ChangedDirMeta[];
  index: RepoIndex | null;
  selectedKey: string | null;
  onSelect: (key: string) => void;
}

function CaseRow({
  item,
  selected,
  onSelect,
}: {
  item: ChangedCase;
  selected: boolean;
  onSelect: (key: string) => void;
}) {
  const { t } = useTranslation();
  const kindLabel = t(CHANGE_KIND_LABEL_KEY[item.kind]);
  const anchor = caseAnchorFor(item);
  const state = useReviewAnchor(anchor);
  const classes = [
    'diff-tree-case',
    selected ? 'is-selected' : '',
    CHANGE_KIND_CLASS[item.kind],
    state.total > 0 ? 'has-threads' : '',
    state.isActive ? 'is-review-active' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div className="diff-tree-row">
      <button
        className={classes}
        type="button"
        title={item.file}
        data-file={item.file}
        aria-current={selected ? 'true' : undefined}
        onClick={() => onSelect(item.key)}
        onContextMenu={state.onContextMenu}
      >
        <span className={`diff-status-badge ${CHANGE_KIND_CLASS[item.kind]}`} aria-label={kindLabel}>
          {KIND_SHORT[item.kind]}
        </span>
        <span className="diff-tree-case-text">
          <span className="diff-tree-case-title">{getCaseTitle(item)}</span>
          <span className="diff-tree-case-path">{item.file}</span>
        </span>
      </button>
      <ReviewTrigger anchor={anchor} className="diff-tree-trigger" />
    </div>
  );
}

function DirMetaRow({
  meta,
  selected,
  onSelect,
}: {
  meta: ChangedDirMeta;
  selected: boolean;
  onSelect: (key: string) => void;
}) {
  const { t } = useTranslation();
  const kindLabel = t(CHANGE_KIND_LABEL_KEY[meta.kind]);
  const anchor = dirMetaGroupAnchorFor(meta);
  const state = useReviewAnchor(anchor);
  const classes = [
    'diff-tree-dirmeta',
    selected ? 'is-selected' : '',
    CHANGE_KIND_CLASS[meta.kind],
    state.total > 0 ? 'has-threads' : '',
    state.isActive ? 'is-review-active' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div className="diff-tree-row">
      <button
        className={classes}
        type="button"
        title={meta.file}
        data-file={meta.file}
        data-dir={meta.dir}
        aria-current={selected ? 'true' : undefined}
        onClick={() => onSelect(meta.key)}
        onContextMenu={state.onContextMenu}
      >
        <span className={`diff-status-badge ${CHANGE_KIND_CLASS[meta.kind]}`} aria-label={kindLabel}>
          {KIND_SHORT[meta.kind]}
        </span>
        <span className="diff-tree-case-text">
          <span className="diff-tree-case-title">{t('diff.dirMeta.title')}</span>
          <span className="diff-tree-case-path">{meta.file}</span>
        </span>
      </button>
      <ReviewTrigger anchor={anchor} className="diff-tree-trigger" />
    </div>
  );
}

function DirectoryNode({
  dir,
  index,
  selectedKey,
  collapsed,
  onToggle,
  onSelect,
}: {
  dir: DiffTreeDirectory;
  index: RepoIndex | null;
  selectedKey: string | null;
  collapsed: ReadonlySet<string>;
  onToggle: (path: string) => void;
  onSelect: (key: string) => void;
}) {
  const { t } = useTranslation();
  const isExpanded = !collapsed.has(dir.path);
  const selectionKey = dirSelectionKey(dir.path);
  const isSelected = selectedKey === selectionKey;
  const anchor = dirGroupAnchorFor(dir.path, index);
  const state = useReviewAnchor(anchor);
  return (
    <div className={`diff-tree-dir${isExpanded ? ' is-expanded' : ''}`}>
      <div
        className={`diff-tree-dir-header${isSelected ? ' is-selected' : ''}${state.total > 0 ? ' has-threads' : ''}`}
        title={dir.path}
        onContextMenu={state.onContextMenu}
      >
        <button
          className="diff-tree-dir-toggle"
          type="button"
          aria-expanded={isExpanded}
          aria-label={t('diff.tree.toggleDirectory', { dir: dir.path })}
          onClick={() => onToggle(dir.path)}
        >
          <ChevronRightIcon className="tree-chevron" />
        </button>
        <button
          className="diff-tree-dir-select"
          type="button"
          title={dir.path}
          aria-current={isSelected ? 'true' : undefined}
          onClick={() => onSelect(selectionKey)}
        >
          <span className="diff-tree-dir-title">{dir.label}</span>
          <span className="tree-count">{dir.total}</span>
        </button>
        <ReviewTrigger anchor={anchor} className="diff-tree-trigger diff-tree-dir-trigger" />
      </div>
      {isExpanded && (
        <div className="diff-tree-children">
          {dir.dirMetas.map((meta) => (
            <DirMetaRow key={meta.key} meta={meta} selected={selectedKey === meta.key} onSelect={onSelect} />
          ))}
          {dir.cases.map((item) => (
            <CaseRow key={item.key} item={item} selected={selectedKey === item.key} onSelect={onSelect} />
          ))}
          {dir.children.map((child) => (
            <DirectoryNode
              key={child.path}
              dir={child}
              index={index}
              selectedKey={selectedKey}
              collapsed={collapsed}
              onToggle={onToggle}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function DiffCaseTree({ changes, dirMetas, index, selectedKey, onSelect }: DiffCaseTreeProps) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const tree = useMemo(() => buildChangeTree(changes, index, dirMetas), [changes, index, dirMetas]);

  if (changes.length === 0 && dirMetas.length === 0) {
    return <div className="diff-tree-empty">{t('diff.tree.noMatches')}</div>;
  }

  const toggleDirectory = (path: string) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <div className="diff-tree">
      {tree.dirMetas.map((meta) => (
        <DirMetaRow key={meta.key} meta={meta} selected={selectedKey === meta.key} onSelect={onSelect} />
      ))}
      {tree.cases.map((item) => (
        <CaseRow key={item.key} item={item} selected={selectedKey === item.key} onSelect={onSelect} />
      ))}
      {tree.children.map((child) => (
        <DirectoryNode
          key={child.path}
          dir={child}
          index={index}
          selectedKey={selectedKey}
          collapsed={collapsed}
          onToggle={toggleDirectory}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}
