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
    tabsLabel: 'Views',
    tabs: {
      browse: 'Browse',
      review: 'Review diff',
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
      description:
        'Compare semantic changes between two Git revisions, including coverage, field edits, and formatting-only changes.',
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
        text: 'See coverage changes, field edits, step changes, and formatting-only diffs.',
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
      rangeLabel: 'Revision range',
      submit: 'Load diff',
      hint: 'Use <code>base..head</code> or <code>base...head</code> (merge-base), for example <code>main..HEAD</code> or <code>HEAD~3...HEAD</code>',
    },
    loading: 'Computing semantic diff…',
    error: {
      title: 'Could not load semantic diff',
      failed: 'Semantic diff failed',
      emptyRange: 'Enter a revision range such as HEAD~1..HEAD',
      requestFailed: 'Request failed with HTTP {{status}}',
    },
    summary: {
      added: 'Added',
      removed: 'Removed',
      modified: 'Modified',
      formatOnly: 'Format-only',
    },
    resolvedRange: 'Resolved range: {{base}} .. {{head}}',
    empty: {
      title: 'No changes found',
      description: 'No case additions, removals, edits, or formatting-only changes.',
    },
    coverage: {
      title: 'Coverage changes',
      noAdded: 'No cases added',
      noRemoved: 'No cases removed',
    },
    modified: {
      title: 'Modified cases',
      empty: 'No modified cases.',
    },
    formatOnly: {
      title: 'Format-only changes',
      empty: 'No formatting-only changes.',
      note: 'These files changed without semantic differences and do not affect coverage or case behavior.',
    },
    change: {
      field: 'field {{field}}',
      tags: 'tags',
      stepAdded: 'step {{index}} added',
      stepRemoved: 'step {{index}} removed',
      stepField: 'step {{index}} {{field}}',
      value: 'value',
      stepReordered: 'step reordered',
      step: 'step {{index}}',
      stepChange: 'step change',
      movedFrom: 'moved from {{file}}',
      noFields: 'No detailed field changes.',
    },
  },
} as const;

export type TranslationShape<T> = {
  [K in keyof T]: T[K] extends string ? string : TranslationShape<T[K]>;
};

export default en;
