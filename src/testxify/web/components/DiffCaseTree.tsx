import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildChangeTree,
  CHANGE_KIND_CLASS,
  CHANGE_KIND_LABEL_KEY,
  getCaseTitle,
  type ChangedCase,
  type ChangeKind,
  type DiffTreeDirectory,
} from '../diff.ts';
import { ChevronRightIcon } from '../icons.tsx';
import type { RepoIndex } from '../types.ts';

const KIND_SHORT: Record<ChangeKind, string> = {
  added: 'A',
  modified: 'M',
  removed: 'D',
  formatOnly: 'F',
};

interface DiffCaseTreeProps {
  changes: readonly ChangedCase[];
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
  return (
    <button
      className={`diff-tree-case${selected ? ' is-selected' : ''} ${CHANGE_KIND_CLASS[item.kind]}`}
      type="button"
      title={item.file}
      data-file={item.file}
      aria-current={selected ? 'true' : undefined}
      onClick={() => onSelect(item.key)}
    >
      <span className={`diff-status-badge ${CHANGE_KIND_CLASS[item.kind]}`} aria-label={kindLabel}>
        {KIND_SHORT[item.kind]}
      </span>
      <span className="diff-tree-case-text">
        <span className="diff-tree-case-title">{getCaseTitle(item)}</span>
        <span className="diff-tree-case-path">{item.file}</span>
      </span>
    </button>
  );
}

export function DiffCaseTree({ changes, index, selectedKey, onSelect }: DiffCaseTreeProps) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const tree = useMemo(() => buildChangeTree(changes, index), [changes, index]);

  if (changes.length === 0) {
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

  const renderDirectory = (dir: DiffTreeDirectory): ReactNode => {
    const isExpanded = !collapsed.has(dir.path);
    return (
      <div key={dir.path} className={`diff-tree-dir${isExpanded ? ' is-expanded' : ''}`}>
        <button
          className="diff-tree-dir-header"
          type="button"
          title={dir.path}
          aria-expanded={isExpanded}
          onClick={() => toggleDirectory(dir.path)}
        >
          <ChevronRightIcon className="tree-chevron" />
          <span className="diff-tree-dir-title">{dir.label}</span>
          <span className="tree-count">{dir.total}</span>
        </button>
        {isExpanded && (
          <div className="diff-tree-children">
            {dir.cases.map((item) => (
              <CaseRow key={item.key} item={item} selected={selectedKey === item.key} onSelect={onSelect} />
            ))}
            {dir.children.map((child) => renderDirectory(child))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="diff-tree">
      {tree.cases.map((item) => (
        <CaseRow key={item.key} item={item} selected={selectedKey === item.key} onSelect={onSelect} />
      ))}
      {tree.children.map((child) => renderDirectory(child))}
    </div>
  );
}
