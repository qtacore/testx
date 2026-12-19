import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import logoUrl from '../../../../logo.svg';
import { caseMatches, dirLabel, fileBase, hasActiveFilters, isSettled } from '../format.ts';
import type { CaseEntry, Filters, RepoIndex } from '../types.ts';
import { ChevronRightIcon, FolderIcon, SearchIcon } from '../icons.tsx';
import { FilterSelect, type FilterOption } from './FilterSelect.tsx';

interface NavigatorProps {
  index: RepoIndex | null;
  fatalError: string | null;
  cases: Record<string, CaseEntry>;
  expanded: ReadonlySet<string>;
  selectedFile: string | null;
  filters: Filters;
  files: string[];
  tags: string[];
  loadStatus: string;
  onFilterChange: (next: Filters) => void;
  onClearFilters: () => void;
  onSelectCase: (file: string) => void;
  onToggleDirectory: (path: string) => void;
  onTagFocus: () => void;
}

function CaseButton({
  file,
  entry,
  selected,
  onSelect,
}: {
  file: string;
  entry: CaseEntry | undefined;
  selected: boolean;
  onSelect: (file: string) => void;
}) {
  const data = entry?.status === 'loaded' ? entry.data : null;
  const isError = entry?.status === 'error';
  const isLoading = entry?.status === 'loading';
  const status = data && typeof data['status'] === 'string' ? `status-${data['status']}` : '';
  const dotClass = isError ? 'status-error' : status;
  const title = data && typeof data['title'] === 'string' ? data['title'] : fileBase(file);

  return (
    <button
      className={`tree-case${selected ? ' is-selected' : ''}`}
      type="button"
      title={file}
      data-file={file}
      onClick={() => onSelect(file)}
    >
      <span className={`case-dot${dotClass ? ` ${dotClass}` : ''}`} aria-hidden="true" />
      <span className="case-label">{title}</span>
      {data && typeof data['priority'] === 'string' ? (
        <span className="case-priority">{data['priority']}</span>
      ) : isLoading ? (
        <span className="case-priority">…</span>
      ) : null}
    </button>
  );
}

function Tree({
  index,
  cases,
  expanded,
  selectedFile,
  filters,
  files,
  onSelectCase,
  onToggleDirectory,
}: {
  index: RepoIndex;
  cases: Record<string, CaseEntry>;
  expanded: ReadonlySet<string>;
  selectedFile: string | null;
  filters: Filters;
  files: string[];
  onSelectCase: (file: string) => void;
  onToggleDirectory: (path: string) => void;
}) {
  const { t } = useTranslation();
  const filtering = hasActiveFilters(filters);
  const root = index.dirs?.[''];

  if (!root) return <div className="tree-empty">{t('navigator.tree.noDirectories')}</div>;

  const hasVisibleCases = (dirPath: string): boolean => {
    const dir = index.dirs?.[dirPath];
    if (!dir) return false;
    if ((dir.cases ?? []).some((file) => caseMatches(file, cases[file], filters, true))) return true;
    return (dir.dirs ?? []).some((child) => hasVisibleCases(child));
  };

  const countVisibleCases = (dirPath: string): number => {
    const dir = index.dirs?.[dirPath];
    if (!dir) return 0;
    const own = (dir.cases ?? []).filter((file) => !filtering || caseMatches(file, cases[file], filters, true)).length;
    return (dir.dirs ?? []).reduce((total, child) => total + countVisibleCases(child), own);
  };

  const renderDirectory = (dirPath: string): ReactNode => {
    const dir = index.dirs?.[dirPath];
    if (!dir) return null;
    if (filtering && !hasVisibleCases(dirPath)) return null;

    const childNodes = (dir.dirs ?? []).map((child) => renderDirectory(child));
    const dirCases = (dir.cases ?? []).filter((file) => !filtering || caseMatches(file, cases[file], filters, true));
    const isExpanded = filtering || expanded.has(dirPath);
    const hasChildren = dirCases.length > 0 || childNodes.some((node) => node !== null);

    return (
      <div key={dirPath} className={`tree-dir${isExpanded ? ' is-expanded' : ''}`}>
        <button
          className="tree-dir-header"
          type="button"
          title={dirPath === '' ? (index.rootName ?? '') : dirPath}
          aria-expanded={isExpanded}
          onClick={() => {
            if (!filtering) onToggleDirectory(dirPath);
          }}
        >
          <ChevronRightIcon className="tree-chevron" />
          <span className="tree-dir-title">
            {dir.title || dirLabel(dirPath, index.rootName) || t('app.repositoryFallbackName')}
          </span>
          <span className="tree-count">{countVisibleCases(dirPath)}</span>
        </button>
        {isExpanded && hasChildren && (
          <div className="tree-children">
            {dirCases.map((file) => (
              <CaseButton
                key={file}
                file={file}
                entry={cases[file]}
                selected={selectedFile === file}
                onSelect={onSelectCase}
              />
            ))}
            {childNodes}
          </div>
        )}
      </div>
    );
  };

  const rootCases = (root.cases ?? []).filter((file) => !filtering || caseMatches(file, cases[file], filters, true));
  const visibleChildren = (root.dirs ?? []).filter((child) => !filtering || hasVisibleCases(child));
  if (filtering && rootCases.length === 0 && visibleChildren.length === 0) {
    return <div className="tree-empty">{t('navigator.tree.noMatches')}</div>;
  }
  if (!filtering && files.length === 0) {
    return <div className="tree-empty">{t('navigator.tree.empty')}</div>;
  }

  return (
    <>
      {rootCases.map((file) => (
        <CaseButton
          key={file}
          file={file}
          entry={cases[file]}
          selected={selectedFile === file}
          onSelect={onSelectCase}
        />
      ))}
      {visibleChildren.map((child) => renderDirectory(child))}
    </>
  );
}

export function Navigator({
  index,
  fatalError,
  cases,
  expanded,
  selectedFile,
  filters,
  files,
  tags,
  loadStatus,
  onFilterChange,
  onClearFilters,
  onSelectCase,
  onToggleDirectory,
  onTagFocus,
}: NavigatorProps) {
  const { t } = useTranslation();
  const root = index?.dirs?.[''] ?? null;
  const title = fatalError
    ? t('navigator.repositoryLoadFailed')
    : root?.title || index?.rootName || t('app.repositoryFallbackName');
  const filtering = hasActiveFilters(filters);
  const loaded = files.filter((file) => isSettled(cases[file])).length;
  const footerTone = fatalError ? 'is-error' : files.length > 0 && loaded >= files.length ? 'is-ready' : 'is-pending';
  const statusOptions: FilterOption[] = [
    { value: '', label: t('navigator.filters.allStatuses') },
    { value: 'draft', label: 'draft' },
    { value: 'active', label: 'active' },
    { value: 'deprecated', label: 'deprecated' },
  ];
  const priorityOptions: FilterOption[] = [
    { value: '', label: t('navigator.filters.allPriorities') },
    { value: 'P0', label: 'P0' },
    { value: 'P1', label: 'P1' },
    { value: 'P2', label: 'P2' },
    { value: 'P3', label: 'P3' },
  ];

  return (
    <aside className="sidebar" aria-label={t('navigator.caseNavigation')}>
      <div className="sidebar-brand">
        <img className="brand-mark" src={logoUrl} alt="" aria-hidden="true" />
        <div className="brand-text">
          <span className="brand-name">testxify</span>
          <span className="brand-sub">{t('navigator.brandSubtitle')}</span>
        </div>
      </div>

      <div className="workspace-pill" title={title}>
        <FolderIcon className="workspace-icon" />
        <span className="workspace-name">{title}</span>
        <span className="readonly-badge">{t('navigator.readOnlyBadge')}</span>
      </div>

      <section className="filters" aria-label={t('navigator.filtersLabel')}>
        <label className="search-field">
          <span className="sr-only">{t('navigator.searchLabel')}</span>
          <SearchIcon className="search-icon" />
          <input
            type="search"
            value={filters.search}
            onChange={(event) => onFilterChange({ ...filters, search: event.target.value })}
            placeholder={t('navigator.searchPlaceholder')}
            autoComplete="off"
          />
        </label>
        <div className="filter-row">
          <FilterSelect
            label={t('navigator.filters.status')}
            value={filters.status}
            options={statusOptions}
            onChange={(value) => onFilterChange({ ...filters, status: value })}
          />
          <FilterSelect
            label={t('navigator.filters.priority')}
            value={filters.priority}
            options={priorityOptions}
            onChange={(value) => onFilterChange({ ...filters, priority: value })}
          />
          <div className="filter-tag">
            <FilterSelect
              label={t('navigator.filters.tag')}
              value={filters.tag}
              options={[
                { value: '', label: t('navigator.filters.allTags') },
                ...tags.map((tag) => ({ value: tag, label: tag })),
              ]}
              onChange={(value) => onFilterChange({ ...filters, tag: value })}
              onOpen={onTagFocus}
            />
          </div>
        </div>
        {filtering && (
          <button className="text-button" type="button" onClick={onClearFilters}>
            {t('navigator.clearFilters')}
          </button>
        )}
      </section>

      <nav className="tree" aria-label={t('navigator.caseTreeLabel')}>
        {fatalError ? (
          <div className="tree-empty">{t('navigator.tree.repositoryLoadFailed')}</div>
        ) : !index ? (
          <div className="tree-empty">{t('common.loadingRepository')}</div>
        ) : (
          <Tree
            index={index}
            cases={cases}
            expanded={expanded}
            selectedFile={selectedFile}
            filters={filters}
            files={files}
            onSelectCase={onSelectCase}
            onToggleDirectory={onToggleDirectory}
          />
        )}
      </nav>

      <footer className="sidebar-footer">
        <span className={`footer-dot ${footerTone}`} aria-hidden="true" />
        <span className="load-status" role="status" aria-live="polite">
          {loadStatus}
        </span>
      </footer>
    </aside>
  );
}
