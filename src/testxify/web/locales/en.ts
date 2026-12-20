const en = {
  common: {
    absent: '(absent)',
    loading: 'Loading…',
    loadingRepository: 'Loading repository…',
    loadingCase: 'Loading case…',
    unknownError: 'Unknown error',
  },
  app: {
    repositoryFallbackName: 'TestX repository',
    activity: {
      label: 'Primary navigation',
      browse: 'Browse',
      review: 'Review',
    },
    browse: {
      title: 'Browse cases',
      description: 'Inspect TestX cases in this read-only repository view.',
      descriptionWithCount_one: 'Inspect {{count}} TestX case in this read-only repository view.',
      descriptionWithCount_other: 'Inspect {{count}} TestX cases in this read-only repository view.',
      indexLoadFailed: 'The repository index could not be loaded.',
    },
    review: {
      title: 'Review diff',
      description: 'Review changed cases in a case tree and inspect added, removed, and edited cases in the case view.',
    },
    actions: {
      loadAllCases: 'Load all cases',
    },
    loadErrorTitle: 'Could not load testxify',
    summaryLabel: 'Repository summary',
    summary: {
      cases: 'Cases',
      directories: 'Directories',
      loaded: 'Loaded',
      matchingFilters: 'Matching filters',
    },
    resizeSidebar: 'Resize sidebar',
    footer: {
      error: 'Error',
      noCases: 'No cases',
      loadedCount: '{{loaded}} / {{total}} cases loaded',
    },
    errors: {
      indexLoadFailed: 'Failed to load repository index (HTTP {{status}})',
      caseRootMustBeMapping: 'Case file root must be a mapping',
    },
    language: {
      label: 'Language',
    },
  },
  navigator: {
    brandSubtitle: 'TestX case browser',
    caseNavigation: 'Case navigation',
    readOnlyBadge: 'Read-only',
    repositoryLoadFailed: 'Failed to load repository',
    filtersLabel: 'Filters',
    searchLabel: 'Search cases',
    searchPlaceholder: 'Search cases…',
    filters: {
      status: 'Status',
      priority: 'Priority',
      tag: 'Tag',
      allStatuses: 'All statuses',
      allPriorities: 'All priorities',
      allTags: 'All tags',
    },
    clearFilters: 'Clear filters',
    caseTreeLabel: 'Case tree',
    tree: {
      repositoryLoadFailed: 'Repository could not be loaded.',
      noDirectories: 'No case directories found.',
      noMatches: 'No cases match the current filters.',
      empty: 'No cases in this repository yet.',
    },
  },
  caseDetail: {
    welcome: {
      title: 'Pick a case to inspect.',
      description:
        'Open a case from the tree to read its steps, preconditions, and metadata. Switch to Review diff to compare two Git revisions without leaving the repository.',
      descriptionBrowseOnly: 'Open a case from the tree to read its steps, preconditions, and metadata.',
      browse: {
        title: 'Browse',
        text: 'Cases load per directory on demand, so large repositories open quickly.',
      },
      filter: {
        title: 'Filter',
        text: 'Narrow cases by status, priority, tag, or free text across the repository.',
      },
      review: {
        title: 'Review',
        text: 'See added, removed, and edited cases in the changed case tree and case view.',
      },
    },
    meta: {
      priority: 'Priority',
      owner: 'Owner',
      id: 'ID',
      tags: 'Tags',
    },
    preconditions: 'Preconditions',
    steps: 'Steps',
    step: {
      action: 'Action',
      expect: 'Expect',
      note: 'Note',
    },
    metaSection: 'Meta',
    renderErrorTitle: 'Could not render {{file}}',
  },
  diff: {
    form: {
      presetsLabel: 'Quick compare',
      rangeLabel: 'Revision range',
      submit: 'Load diff',
      hint: 'Use <code>base..head</code> or <code>base...head</code> (merge-base), for example <code>main..HEAD</code>. <code>INDEX</code> reads the staging area and <code>WORKTREE</code> the working tree',
      presets: {
        uncommitted: 'Uncommitted',
        staged: 'Staged',
        unstaged: 'Unstaged',
        lastCommit: 'Last commit',
      },
    },
    loading: 'Computing semantic diff…',
    error: {
      title: 'Could not load semantic diff',
      failed: 'Semantic diff failed',
      emptyRange: 'Enter a revision range such as HEAD~1..HEAD',
      requestFailed: 'Request failed with HTTP {{status}}',
    },
    summaryFilterLabel: 'Filter changed cases by status',
    kind: {
      added: 'Added',
      modified: 'Modified',
      removed: 'Removed',
      formatOnly: 'Format-only',
    },
    resolvedRange: 'Resolved range: {{base}} .. {{head}}',
    empty: {
      title: 'No changes found',
      description: 'No case additions, removals, edits, or formatting-only changes.',
    },
    tree: {
      label: 'Changed case tree',
      title: 'Changed cases',
      clearFilter: 'Show all',
      noMatches: 'No changed cases in this category.',
    },
    panel: {
      label: 'Diff review panel',
    },
    detail: {
      label: 'Case change detail',
      movedFrom: 'Moved from {{file}}',
      prev: 'Previous change',
      next: 'Next change',
    },
    caseDiff: {
      addedNote: 'This case was added in this revision range.',
      removedNote: 'This case was removed in this revision range.',
      formatOnlyNote: 'Only formatting changed for this case; there are no semantic differences.',
      stepAdded: 'Added step',
      stepRemoved: 'Removed step',
      stepModified: 'Modified step',
      stepMoved: 'Moved from step {{index}}',
      otherChanges: 'Other changes',
    },
    change: {
      value: 'Value',
    },
  },
} as const;

export type TranslationShape<T> = {
  [K in keyof T]: T[K] extends string ? string : TranslationShape<T[K]>;
};

export default en;
