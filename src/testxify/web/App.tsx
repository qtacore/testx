import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { parseDocument } from 'yaml';
import { fetchCaseText, fetchDiff, fetchIndex, supportsDiff } from '@testxify/source';
import { ActivityBar } from './components/ActivityBar.tsx';
import { CaseDetail } from './components/CaseDetail.tsx';
import { DiffReview } from './components/DiffReview.tsx';
import { ErrorCard } from './components/ErrorCard.tsx';
import { FilterSelect } from './components/FilterSelect.tsx';
import { IssuesPanel } from './components/IssuesPanel.tsx';
import { Navigator } from './components/Navigator.tsx';
import { ReviewOverlay } from './components/ReviewCards.tsx';
import { ReviewPanel } from './components/ReviewPanel.tsx';
import type { ChangeKind } from './diff.ts';
import { caseMatches, collectCaseFiles, collectTags, hasActiveFilters, isRecord, isSettled } from './format.ts';
import { changeLanguage, i18next, LANGUAGE_OPTIONS, normalizeLanguage } from './i18n.ts';
import { DownloadIcon } from './icons.tsx';
import { ReviewContext, useReviewController } from './review-context.tsx';
import { SourceError } from './source/types.ts';
import type { CaseData, CaseEntry, DiffState, Filters, RepoIndex, View } from './types.ts';
import { buildRouteUrl, DEFAULT_DIFF_RANGE, readRoute } from './url.ts';

const EMPTY_FILTERS: Filters = { search: '', tag: '', priority: '', status: '' };

const SIDEBAR_DEFAULT_WIDTH = 240;
const SIDEBAR_MIN_WIDTH = 200;
const SIDEBAR_MAX_WIDTH = 640;
const SIDEBAR_STORAGE_KEY = 'testxify.sidebar-width';

function syncUrl(view: View, range: string, mode: 'push' | 'replace'): void {
  const next = buildRouteUrl(window.location.href, view, range);
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next === current) return;
  if (mode === 'push') window.history.pushState(null, '', next);
  else window.history.replaceState(null, '', next);
}

function maxSidebarWidth(): number {
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(window.innerWidth * 0.6)));
}

function clampSidebarWidth(width: number): number {
  return Math.min(maxSidebarWidth(), Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

function readStoredSidebarWidth(): number {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
    if (raw === null) return SIDEBAR_DEFAULT_WIDTH;
    const value = Number.parseInt(raw, 10);
    return Number.isFinite(value) ? clampSidebarWidth(value) : SIDEBAR_DEFAULT_WIDTH;
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
}

export default function App() {
  const { t, i18n } = useTranslation();
  const [index, setIndex] = useState<RepoIndex | null>(null);
  const indexRef = useRef<RepoIndex | null>(null);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [cases, setCases] = useState<Record<string, CaseEntry>>({});
  const casesRef = useRef<Record<string, CaseEntry>>({});
  const promisesRef = useRef<Map<string, Promise<CaseEntry>>>(new Map());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['']));
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [initialRoute] = useState(() => readRoute(window.location.search, supportsDiff));
  const [view, setView] = useState<View>(initialRoute.view);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [loadingAll, setLoadingAll] = useState(false);
  const loadingAllRef = useRef(false);
  const [diffRange, setDiffRange] = useState(initialRoute.range ?? DEFAULT_DIFF_RANGE);
  const [activeRange, setActiveRange] = useState(initialRoute.range ?? DEFAULT_DIFF_RANGE);
  const [diffState, setDiffState] = useState<DiffState>({ status: 'idle' });
  const [diffKind, setDiffKind] = useState<ChangeKind | null>(null);
  const [selectedDiffKey, setSelectedDiffKey] = useState<string | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => readStoredSidebarWidth());
  const [resizing, setResizing] = useState(false);
  const diffRequestIdRef = useRef(0);
  const requestedRangeRef = useRef<string | null>(null);
  const diffLoadingRef = useRef(false);
  const urlSyncedRef = useRef(false);

  const commitCases = useCallback((update: (current: Record<string, CaseEntry>) => Record<string, CaseEntry>) => {
    const next = update(casesRef.current);
    casesRef.current = next;
    setCases(next);
  }, []);

  const setEntry = useCallback(
    (entry: CaseEntry) => {
      commitCases((current) => ({ ...current, [entry.file]: entry }));
    },
    [commitCases],
  );

  const loadCase = useCallback(
    async (file: string): Promise<CaseEntry> => {
      const existing = casesRef.current[file];
      if (existing && (existing.status === 'loaded' || existing.status === 'error')) return existing;
      const inFlight = promisesRef.current.get(file);
      if (inFlight) return inFlight;

      setEntry({ file, status: 'loading', data: null, error: null });

      const promise = (async () => {
        let next: CaseEntry;
        try {
          const source = await fetchCaseText(file);
          const doc = parseDocument(source, { version: '1.2', prettyErrors: true });
          if (doc.errors.length > 0) throw new Error(doc.errors[0]?.message ?? 'YAML parse error');
          const data: unknown = doc.toJS();
          if (!isRecord(data)) throw new Error(i18next.t('app.errors.caseRootMustBeMapping'));
          next = { file, status: 'loaded', data: data as CaseData, error: null };
        } catch (err) {
          next = {
            file,
            status: 'error',
            data: null,
            error: err instanceof Error ? err.message : String(err),
          };
        }
        promisesRef.current.delete(file);
        setEntry(next);
        return next;
      })();

      promisesRef.current.set(file, promise);
      return promise;
    },
    [setEntry],
  );

  const loadDirectory = useCallback(
    async (dirPath: string): Promise<void> => {
      const dir = indexRef.current?.dirs?.[dirPath];
      if (!dir) return;
      const pending = (dir.cases ?? []).filter((file) => {
        const entry = casesRef.current[file];
        return !entry || (entry.status !== 'loaded' && entry.status !== 'error');
      });
      if (pending.length === 0) return;
      await Promise.all(pending.map((file) => loadCase(file)));
    },
    [loadCase],
  );

  const ensureAllCasesLoaded = useCallback(async (): Promise<void> => {
    if (loadingAllRef.current) return;
    const files = collectCaseFiles(indexRef.current);
    const missing = files.filter((file) => !isSettled(casesRef.current[file]));
    if (missing.length === 0) return;

    loadingAllRef.current = true;
    setLoadingAll(true);
    try {
      let cursor = 0;
      const concurrency = Math.min(6, Math.max(1, missing.length));
      await Promise.all(
        Array.from({ length: concurrency }, async () => {
          while (cursor < missing.length) {
            const file = missing[cursor];
            if (file === undefined) break;
            cursor += 1;
            await loadCase(file);
          }
        }),
      );
    } finally {
      loadingAllRef.current = false;
      setLoadingAll(false);
    }
  }, [loadCase]);

  const loadDiff = useCallback(async (range: string, silent = false): Promise<void> => {
    const requestId = ++diffRequestIdRef.current;
    requestedRangeRef.current = range;
    diffLoadingRef.current = true;
    if (!silent) {
      setDiffKind(null);
      setSelectedDiffKey(null);
      setDiffState({ status: 'loading' });
    }

    try {
      const { status, payload } = await fetchDiff(range);
      if (requestId !== diffRequestIdRef.current) return;
      if (status < 200 || status >= 300 || !payload || payload.ok === false) {
        if (!silent) {
          setDiffState({
            status: 'error',
            message: payload?.error || i18next.t('diff.error.requestFailed', { status }),
          });
        }
        return;
      }
      setDiffState({ status: 'loaded', payload });
    } catch (err) {
      if (requestId !== diffRequestIdRef.current) return;
      if (!silent) {
        setDiffState({ status: 'error', message: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      if (requestId === diffRequestIdRef.current) diffLoadingRef.current = false;
    }
  }, []);

  const handleRefreshDiff = useCallback(() => {
    const trimmed = activeRange.trim();
    if (trimmed === '') return;
    void loadDiff(trimmed, true);
  }, [activeRange, loadDiff]);

  const handleOpenIssues = useCallback(() => {
    setView('issues');
  }, []);

  const handleOpenIssueInDiff = useCallback((key: string) => {
    setDiffKind(null);
    setSelectedDiffKey(key);
    setView('review');
  }, []);

  const diffRangeKey =
    diffState.status === 'loaded' && diffState.payload.ok !== false ? diffState.payload.rangeKey : undefined;
  const reviewActive = view === 'review' || view === 'issues';
  const review = useReviewController({
    range: activeRange,
    ...(diffRangeKey === undefined ? {} : { rangeKey: diffRangeKey }),
    active: reviewActive,
    onRefreshDiff: handleRefreshDiff,
    onOpenIssues: handleOpenIssues,
  });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const payload = await fetchIndex();
        if (cancelled) return;
        indexRef.current = payload;
        setIndex(payload);
        const root = payload.dirs?.[''] ?? { path: '', cases: [], dirs: [] };
        if ((root.cases ?? []).length > 0) void loadDirectory('');
      } catch (err) {
        if (cancelled) return;
        const message =
          err instanceof SourceError
            ? i18next.t('app.errors.indexLoadFailed', { status: err.status })
            : err instanceof Error
              ? err.message
              : String(err);
        setFatalError(message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadDirectory]);

  useEffect(() => {
    const mode = urlSyncedRef.current ? 'push' : 'replace';
    urlSyncedRef.current = true;
    syncUrl(view, activeRange, mode);
  }, [view, activeRange]);

  useEffect(() => {
    if (view !== 'review' && view !== 'issues') return;
    const trimmed = activeRange.trim();
    if (trimmed === '') {
      setDiffState({ status: 'error', message: i18next.t('diff.error.emptyRange') });
      return;
    }
    if (requestedRangeRef.current === trimmed || diffLoadingRef.current) return;
    void loadDiff(trimmed);
  }, [view, activeRange, loadDiff]);

  useEffect(() => {
    if (view === 'browse') review.closeOverlay();
  }, [view, review.closeOverlay]);

  useEffect(() => {
    const handlePopState = () => {
      const route = readRoute(window.location.search, supportsDiff);
      setView(route.view);
      if (route.view === 'review' || route.view === 'issues') {
        const nextRange = route.range ?? DEFAULT_DIFF_RANGE;
        setDiffRange(nextRange);
        setActiveRange(nextRange);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const files = useMemo(() => collectCaseFiles(index), [index]);
  const tags = useMemo(() => collectTags(cases, filters.tag), [cases, filters.tag]);
  const loaded = files.filter((file) => isSettled(cases[file])).length;
  const allLoaded = files.length === 0 || loaded >= files.length;
  const root = index?.dirs?.[''] ?? null;
  const dirCount = index ? Math.max(0, Object.keys(index.dirs ?? {}).length - 1) : 0;
  const filtering = hasActiveFilters(filters);
  const matched = filtering ? files.filter((file) => caseMatches(file, cases[file], filters, true)).length : 0;

  const language = normalizeLanguage(i18n.resolvedLanguage ?? i18n.language) ?? 'en';

  useEffect(() => {
    if (fatalError) {
      document.title = 'testxify';
      return;
    }
    if (!index) return;
    document.title = `${root?.title || index.rootName || t('app.repositoryFallbackName')} · testxify`;
  }, [index, root, fatalError, t]);

  const selectedEntry = selectedFile ? cases[selectedFile] : undefined;

  const handleFilterChange = (next: Filters) => {
    setFilters(next);
    if (!hasActiveFilters(next) || loadingAllRef.current) return;
    const currentFiles = collectCaseFiles(indexRef.current);
    if (!currentFiles.every((file) => isSettled(casesRef.current[file]))) {
      void ensureAllCasesLoaded();
    }
  };

  const handleClearFilters = () => {
    setFilters(EMPTY_FILTERS);
  };

  const handleTagFocus = () => {
    if (loadingAllRef.current) return;
    const currentFiles = collectCaseFiles(indexRef.current);
    if (!currentFiles.every((file) => isSettled(casesRef.current[file]))) {
      void ensureAllCasesLoaded();
    }
  };

  const handleToggleDirectory = (dirPath: string) => {
    if (expanded.has(dirPath)) {
      setExpanded((previous) => {
        const next = new Set(previous);
        next.delete(dirPath);
        return next;
      });
      return;
    }
    setExpanded((previous) => new Set(previous).add(dirPath));
    void loadDirectory(dirPath);
  };

  const handleSelectCase = (file: string) => {
    setSelectedFile(file);
    setView('browse');
    const dirPath = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '';
    setExpanded((previous) => {
      const next = new Set(previous);
      next.add('');
      let current = '';
      for (const segment of dirPath.split('/').filter(Boolean)) {
        current = current === '' ? segment : `${current}/${segment}`;
        next.add(current);
      }
      return next;
    });
    if (dirPath !== '') void loadDirectory(dirPath);
    void loadCase(file);
  };

  const handleViewChange = (next: View) => {
    if (next === 'issues') setDiffKind(null);
    setView(next);
  };

  const handleDiffSubmit = () => {
    const trimmed = diffRange.trim();
    if (trimmed === '') {
      setDiffState({ status: 'error', message: t('diff.error.emptyRange') });
      return;
    }
    setActiveRange(trimmed);
    void loadDiff(trimmed);
  };

  const handleDiffRangeSelect = (next: string) => {
    setDiffRange(next);
    setActiveRange(next);
    void loadDiff(next);
  };

  const loadStatus = fatalError
    ? t('app.footer.error')
    : index
      ? files.length === 0
        ? t('app.footer.noCases')
        : t('app.footer.loadedCount', { loaded, total: files.length })
      : '';

  const pageTitle =
    view === 'browse' ? t('app.browse.title') : view === 'issues' ? t('app.issues.title') : t('app.review.title');
  const pageDescription = fatalError
    ? t('app.browse.indexLoadFailed')
    : view === 'browse'
      ? root?.description ||
        (index ? t('app.browse.descriptionWithCount', { count: files.length }) : t('app.browse.description'))
      : view === 'issues'
        ? t('app.issues.description')
        : t('app.review.description');

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(sidebarWidth));
    } catch {
      // Ignore storage failures in restricted environments.
    }
  }, [sidebarWidth]);

  useEffect(() => {
    const handleWindowResize = () => setSidebarWidth((current) => clampSidebarWidth(current));
    window.addEventListener('resize', handleWindowResize);
    return () => window.removeEventListener('resize', handleWindowResize);
  }, []);

  const handleResizerPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    setResizing(true);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      setSidebarWidth(clampSidebarWidth(startWidth + moveEvent.clientX - startX));
    };
    const handlePointerUp = () => {
      setResizing(false);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
  };

  const handleResizerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 48 : 16;
    if (event.key === 'ArrowLeft') setSidebarWidth((current) => clampSidebarWidth(current - step));
    else if (event.key === 'ArrowRight') setSidebarWidth((current) => clampSidebarWidth(current + step));
    else if (event.key === 'Home') setSidebarWidth(SIDEBAR_MIN_WIDTH);
    else if (event.key === 'End') setSidebarWidth(maxSidebarWidth());
    else return;
    event.preventDefault();
  };

  return (
    <ReviewContext.Provider value={review}>
      <div
        className={`app-shell${resizing ? ' is-resizing' : ''}`}
        style={{ '--sidebar-width': `${sidebarWidth}px` } as CSSProperties}
      >
        <ActivityBar
          view={view}
          supportsDiff={supportsDiff}
          issueCount={review.issueCount}
          onChange={handleViewChange}
        />

        {view !== 'issues' && (
          <>
            <aside
              className={`context-panel${view === 'browse' ? '' : ' is-review'}`}
              aria-label={view === 'browse' ? t('navigator.caseNavigation') : t('diff.panel.label')}
            >
              {view === 'browse' ? (
                <Navigator
                  index={index}
                  fatalError={fatalError}
                  cases={cases}
                  expanded={expanded}
                  selectedFile={selectedFile}
                  filters={filters}
                  files={files}
                  tags={tags}
                  loadStatus={loadStatus}
                  onFilterChange={handleFilterChange}
                  onClearFilters={handleClearFilters}
                  onSelectCase={handleSelectCase}
                  onToggleDirectory={handleToggleDirectory}
                  onTagFocus={handleTagFocus}
                />
              ) : (
                <ReviewPanel
                  index={index}
                  range={diffRange}
                  onRangeChange={setDiffRange}
                  onSubmit={handleDiffSubmit}
                  onSelectRange={handleDiffRangeSelect}
                  state={diffState}
                  activeKind={diffKind}
                  onActiveKindChange={setDiffKind}
                  selectedKey={selectedDiffKey}
                  onSelectKey={setSelectedDiffKey}
                />
              )}
            </aside>

            <div
              className="sidebar-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label={t('app.resizeSidebar')}
              aria-valuemin={SIDEBAR_MIN_WIDTH}
              aria-valuemax={SIDEBAR_MAX_WIDTH}
              aria-valuenow={sidebarWidth}
              tabIndex={0}
              onPointerDown={handleResizerPointerDown}
              onKeyDown={handleResizerKeyDown}
              onDoubleClick={() => setSidebarWidth(SIDEBAR_DEFAULT_WIDTH)}
            />
          </>
        )}

        <main className={`main${view === 'issues' ? ' is-issues' : ''}`}>
          <header className="page-header">
            <div className="page-heading">
              <h1>{pageTitle}</h1>
              <p className="page-description">{pageDescription}</p>
            </div>
            <div className="page-actions">
              <div className="language-switch">
                <FilterSelect
                  label={t('app.language.label')}
                  value={language}
                  options={LANGUAGE_OPTIONS}
                  onChange={(value) => changeLanguage(value)}
                />
              </div>
              {view === 'browse' && index && !fatalError && (!allLoaded || loadingAll) && (
                <button
                  className="primary-button"
                  type="button"
                  disabled={loadingAll || allLoaded}
                  onClick={() => void ensureAllCasesLoaded()}
                >
                  <DownloadIcon className="button-icon" />
                  {loadingAll ? t('common.loading') : t('app.actions.loadAllCases')}
                </button>
              )}
            </div>
          </header>

          <div className="main-content">
            {view === 'browse' ? (
              <section id="browse-view" className="view" aria-label={t('app.browse.title')}>
                {fatalError ? (
                  <ErrorCard title={t('app.loadErrorTitle')} message={fatalError} />
                ) : (
                  <>
                    {index && (
                      <div className="stat-row" aria-label={t('app.summaryLabel')}>
                        <div className="stat-card">
                          <span className="stat-label">{t('app.summary.cases')}</span>
                          <span className="stat-value">{files.length}</span>
                        </div>
                        <div className="stat-card">
                          <span className="stat-label">{t('app.summary.directories')}</span>
                          <span className="stat-value">{dirCount}</span>
                        </div>
                        <div className="stat-card">
                          <span className="stat-label">{t('app.summary.loaded')}</span>
                          <span className="stat-value">
                            {loaded}
                            <span className="stat-suffix"> / {files.length}</span>
                          </span>
                        </div>
                        {filtering && (
                          <div className="stat-card is-active">
                            <span className="stat-label">{t('app.summary.matchingFilters')}</span>
                            <span className="stat-value">{matched}</span>
                          </div>
                        )}
                      </div>
                    )}
                    <CaseDetail index={index} selectedFile={selectedFile} entry={selectedEntry} onLoadCase={loadCase} />
                  </>
                )}
              </section>
            ) : view === 'issues' ? (
              <section id="issues-view" className="view" aria-label={t('app.issues.title')}>
                <IssuesPanel index={index} state={diffState} onOpenInDiff={handleOpenIssueInDiff} />
              </section>
            ) : (
              <section id="review-view" className="view" aria-label={t('app.review.title')}>
                <DiffReview
                  index={index}
                  activeKind={diffKind}
                  selectedKey={selectedDiffKey}
                  onSelectKey={setSelectedDiffKey}
                  state={diffState}
                />
              </section>
            )}
          </div>
        </main>
      </div>
      {view !== 'browse' && <ReviewOverlay />}
    </ReviewContext.Provider>
  );
}
