import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { parseDocument } from 'yaml';
import { CaseDetail } from './components/CaseDetail.tsx';
import { DiffReview } from './components/DiffReview.tsx';
import { ErrorCard } from './components/ErrorCard.tsx';
import { FilterSelect } from './components/FilterSelect.tsx';
import { Navigator } from './components/Navigator.tsx';
import { caseMatches, collectCaseFiles, collectTags, hasActiveFilters, isRecord, isSettled } from './format.ts';
import { changeLanguage, i18next, LANGUAGE_OPTIONS, normalizeLanguage } from './i18n.ts';
import { DownloadIcon } from './icons.tsx';
import type { CaseData, CaseEntry, DiffResponse, DiffState, Filters, RepoIndex, View } from './types.ts';

const EMPTY_FILTERS: Filters = { search: '', tag: '', priority: '', status: '' };

const SIDEBAR_DEFAULT_WIDTH = 240;
const SIDEBAR_MIN_WIDTH = 200;
const SIDEBAR_MAX_WIDTH = 640;
const SIDEBAR_STORAGE_KEY = 'testxify.sidebar-width';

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
  const [view, setView] = useState<View>('browse');
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [loadingAll, setLoadingAll] = useState(false);
  const loadingAllRef = useRef(false);
  const [diffRange, setDiffRange] = useState('HEAD~1..HEAD');
  const [diffState, setDiffState] = useState<DiffState>({ status: 'idle' });
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => readStoredSidebarWidth());
  const [resizing, setResizing] = useState(false);
  const diffRequestIdRef = useRef(0);
  const diffTouchedRef = useRef(false);
  const diffLoadingRef = useRef(false);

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
          const res = await fetch(`/api/file?path=${encodeURIComponent(file)}`);
          if (!res.ok) {
            let message = `HTTP ${res.status}`;
            try {
              const payload: unknown = await res.json();
              if (isRecord(payload) && typeof payload['error'] === 'string') message = payload['error'];
            } catch {
              // Keep the HTTP status message.
            }
            throw new Error(message);
          }
          const source = await res.text();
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

  const loadDiff = useCallback(async (range: string): Promise<void> => {
    const requestId = ++diffRequestIdRef.current;
    diffTouchedRef.current = true;
    diffLoadingRef.current = true;
    setDiffState({ status: 'loading' });

    try {
      const res = await fetch(`/api/diff?range=${encodeURIComponent(range)}`);
      const payload = (await res.json().catch(() => null)) as DiffResponse | null;
      if (requestId !== diffRequestIdRef.current) return;
      if (!res.ok || !payload || payload.ok === false) {
        setDiffState({
          status: 'error',
          message: payload?.error || i18next.t('diff.error.requestFailed', { status: res.status }),
        });
        return;
      }
      setDiffState({ status: 'loaded', payload });
    } catch (err) {
      if (requestId !== diffRequestIdRef.current) return;
      setDiffState({ status: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      if (requestId === diffRequestIdRef.current) diffLoadingRef.current = false;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/index');
        if (!res.ok) throw new Error(i18next.t('app.errors.indexLoadFailed', { status: res.status }));
        const payload = (await res.json()) as RepoIndex;
        if (cancelled) return;
        indexRef.current = payload;
        setIndex(payload);
        const root = payload.dirs?.[''] ?? { path: '', cases: [], dirs: [] };
        if ((root.cases ?? []).length > 0) void loadDirectory('');
      } catch (err) {
        if (cancelled) return;
        setFatalError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadDirectory]);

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
    setView(next);
    if (next !== 'review' || diffTouchedRef.current || diffLoadingRef.current) return;
    const trimmed = diffRange.trim();
    if (trimmed === '') {
      setDiffState({ status: 'error', message: t('diff.error.emptyRange') });
      return;
    }
    void loadDiff(trimmed);
  };

  const handleDiffSubmit = () => {
    const trimmed = diffRange.trim();
    if (trimmed === '') {
      setDiffState({ status: 'error', message: t('diff.error.emptyRange') });
      return;
    }
    void loadDiff(trimmed);
  };

  const loadStatus = fatalError
    ? t('app.footer.error')
    : index
      ? files.length === 0
        ? t('app.footer.noCases')
        : t('app.footer.loadedCount', { loaded, total: files.length })
      : '';

  const pageTitle = view === 'browse' ? t('app.browse.title') : t('app.review.title');
  const pageDescription = fatalError
    ? t('app.browse.indexLoadFailed')
    : view === 'browse'
      ? root?.description ||
        (index ? t('app.browse.descriptionWithCount', { count: files.length }) : t('app.browse.description'))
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
    <div
      className={`app-shell${resizing ? ' is-resizing' : ''}`}
      style={{ '--sidebar-width': `${sidebarWidth}px` } as CSSProperties}
    >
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

      <main className="main">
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
            {index && !fatalError && (!allLoaded || loadingAll) && (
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

        <div className="page-controls">
          <div className="view-tabs" role="tablist" aria-label={t('app.tabsLabel')}>
            <button
              id="tab-browse"
              className={`tab${view === 'browse' ? ' is-active' : ''}`}
              role="tab"
              aria-selected={view === 'browse'}
              aria-controls="browse-view"
              type="button"
              onClick={() => handleViewChange('browse')}
            >
              {t('app.tabs.browse')}
            </button>
            <button
              id="tab-review"
              className={`tab${view === 'review' ? ' is-active' : ''}`}
              role="tab"
              aria-selected={view === 'review'}
              aria-controls="review-view"
              type="button"
              onClick={() => handleViewChange('review')}
            >
              {t('app.tabs.review')}
            </button>
          </div>
        </div>

        <div className="main-content">
          {view === 'browse' ? (
            <section id="browse-view" className="view" role="tabpanel" aria-labelledby="tab-browse">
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
          ) : (
            <section id="review-view" className="view" role="tabpanel" aria-labelledby="tab-review">
              <DiffReview
                range={diffRange}
                onRangeChange={setDiffRange}
                onSubmit={handleDiffSubmit}
                state={diffState}
              />
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
