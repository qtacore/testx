import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CHANGE_KIND_CLASS,
  CHANGE_KIND_LABEL_KEY,
  collectChanges,
  collectDirMetaChanges,
  directoryLabel,
  dirSelectionKey,
  getCaseTitle,
  type ChangeKind,
} from '../diff.ts';
import { ChevronDownIcon, ChevronRightIcon } from '../icons.tsx';
import { useReview } from '../review-context.tsx';
import { anchorOwner, type AnchorOwner } from '../review-targets.ts';
import type { DiffState, RepoIndex, ReviewAnchor, ReviewComment, ReviewDraft, ReviewRound } from '../types.ts';
import { ReviewCommentCard, ReviewDraftCard, reviewAnchorTitle, STATUS_LABEL_KEY } from './ReviewCards.tsx';
import { ErrorCard } from './ErrorCard.tsx';
import { LoadingState } from './LoadingState.tsx';

const KIND_SHORT: Record<ChangeKind, string> = {
  added: 'A',
  modified: 'M',
  removed: 'D',
  formatOnly: 'F',
};

interface ThreadCounts {
  drafts: number;
  open: number;
  resolved: number;
  outdated: number;
}

function countThreads(drafts: readonly ReviewDraft[], comments: readonly ReviewComment[]): ThreadCounts {
  let open = 0;
  let resolved = 0;
  let outdated = 0;
  for (const comment of comments) {
    if (comment.status === 'resolved') {
      resolved += 1;
    } else {
      open += 1;
      if (comment.anchorStatus === 'outdated') outdated += 1;
    }
  }
  return { drafts: drafts.length, open, resolved, outdated };
}

interface IssueGroup {
  id: string;
  ownerType: AnchorOwner['type'];
  selectionKey: string | null;
  kind: ChangeKind | null;
  title: string;
  path: string;
  drafts: ReviewDraft[];
  comments: ReviewComment[];
}

function ownerGroupKey(owner: AnchorOwner): string {
  switch (owner.type) {
    case 'case':
      return `case:${owner.key}`;
    case 'dirMeta':
      return `dirMeta:${owner.key}`;
    case 'directory':
      return `directory:${owner.dir}`;
    case 'round':
      return 'round';
    default:
      return 'none';
  }
}

interface ActiveRound {
  id: string;
  kind: 'drafts' | 'history-drafts' | 'round';
  history: boolean;
  drafts: ReviewDraft[];
  comments: ReviewComment[];
  round: ReviewRound | null;
}

function CountChips({ counts }: { counts: ThreadCounts }) {
  const { t } = useTranslation();
  return (
    <>
      {counts.drafts > 0 && (
        <span className="review-chip issues-chip is-draft">{t('issues.drafts', { count: counts.drafts })}</span>
      )}
      {counts.open > 0 && (
        <span className="review-chip issues-chip is-open">{t('issues.commentsOpen', { count: counts.open })}</span>
      )}
      {counts.resolved > 0 && (
        <span className="review-chip issues-chip is-resolved">
          {t('issues.commentsResolved', { count: counts.resolved })}
        </span>
      )}
      {counts.outdated > 0 && (
        <span className="review-chip issues-chip is-outdated">
          {t('issues.commentsOutdated', { count: counts.outdated })}
        </span>
      )}
    </>
  );
}

interface RoundCardProps {
  id: string;
  name: string;
  isDraft: boolean;
  history: boolean;
  selected: boolean;
  counts: ThreadCounts;
  round: ReviewRound | null;
  onSelect: (id: string) => void;
}

function RoundCard({ id, name, isDraft, history, selected, counts, round, onSelect }: RoundCardProps) {
  const { t } = useTranslation();
  const classes = [
    'issues-round-card',
    selected ? 'is-selected' : '',
    isDraft ? 'is-drafts' : '',
    history ? 'is-history' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <li>
      <button type="button" className={classes} aria-pressed={selected} onClick={() => onSelect(id)}>
        <span className="issues-round-head">
          <span className="issues-round-name">{name}</span>
          {isDraft ? (
            <span className="review-chip issues-chip is-draft">{t('issues.unsubmitted')}</span>
          ) : round !== null ? (
            <span className={`review-status is-${round.status}`}>{t(STATUS_LABEL_KEY[round.status])}</span>
          ) : null}
        </span>
        {history && (
          <span className="issues-round-chips">
            <span className="review-chip is-anchor-outdated">{t('review.drafts.oldSnapshot')}</span>
          </span>
        )}
        {!isDraft && round !== null && (
          <span className="issues-round-meta">{t('issues.commentsCount', { count: round.comments.length })}</span>
        )}
        <span className="issues-round-chips">
          <CountChips counts={counts} />
          {isDraft && counts.drafts === 0 && <span className="issues-chip is-empty">{t('issues.noDrafts')}</span>}
        </span>
        {round?.claimed !== undefined && (
          <span className="issues-round-claimed">{t('review.round.claimedBy', { agent: round.claimed.by })}</span>
        )}
        {round !== null && round.summary !== '' && <span className="issues-round-summary">{round.summary}</span>}
      </button>
    </li>
  );
}

interface IssuesPanelProps {
  index: RepoIndex | null;
  state: DiffState;
  onOpenInDiff: (key: string) => void;
}

export function IssuesPanel({ index, state, onOpenInDiff }: IssuesPanelProps) {
  const { t } = useTranslation();
  const review = useReview();
  const [summary, setSummary] = useState('');
  const [selectedRoundId, setSelectedRoundId] = useState<string | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const payload = state.status === 'loaded' && state.payload.ok !== false ? state.payload : null;
  const changes = useMemo(() => (payload === null ? [] : collectChanges(payload)), [payload]);
  const dirMetas = useMemo(() => (payload === null ? [] : collectDirMetaChanges(payload)), [payload]);
  const reviewState = review.state;
  const drafts = useMemo(() => reviewState?.drafts ?? [], [reviewState]);
  const historyDrafts = useMemo(() => reviewState?.historyDrafts ?? [], [reviewState]);
  const currentRounds = useMemo(
    () => [...(reviewState?.rounds ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [reviewState],
  );
  const historyRounds = useMemo(
    () => [...(reviewState?.historyRounds ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [reviewState],
  );

  const currentComments = useMemo(() => currentRounds.flatMap((round) => round.comments), [currentRounds]);
  const currentCounts = useMemo(() => countThreads(drafts, currentComments), [drafts, currentComments]);

  const defaultRoundId = drafts.length > 0 ? 'drafts' : (currentRounds[0]?.id ?? 'drafts');
  const roundIds = useMemo(() => {
    const ids = new Set<string>(['drafts']);
    if (historyDrafts.length > 0) ids.add('history-drafts');
    for (const round of currentRounds) ids.add(round.id);
    for (const round of historyRounds) ids.add(round.id);
    return ids;
  }, [historyDrafts.length, currentRounds, historyRounds]);
  const effectiveRoundId = selectedRoundId !== null && roundIds.has(selectedRoundId) ? selectedRoundId : defaultRoundId;

  const activeRound = useMemo<ActiveRound | null>(() => {
    if (effectiveRoundId === 'drafts') {
      return { id: effectiveRoundId, kind: 'drafts', history: false, drafts, comments: [], round: null };
    }
    if (effectiveRoundId === 'history-drafts') {
      if (historyDrafts.length === 0) return null;
      return {
        id: effectiveRoundId,
        kind: 'history-drafts',
        history: true,
        drafts: historyDrafts,
        comments: [],
        round: null,
      };
    }
    const current = currentRounds.find((round) => round.id === effectiveRoundId);
    if (current !== undefined) {
      return {
        id: current.id,
        kind: 'round',
        history: false,
        drafts: [],
        comments: current.comments,
        round: current,
      };
    }
    const old = historyRounds.find((round) => round.id === effectiveRoundId);
    if (old !== undefined) {
      return { id: old.id, kind: 'round', history: true, drafts: [], comments: old.comments, round: old };
    }
    return null;
  }, [effectiveRoundId, drafts, historyDrafts, currentRounds, historyRounds]);

  const groups = useMemo<IssueGroup[]>(() => {
    if (activeRound === null) return [];
    const map = new Map<string, IssueGroup>();
    const ensureGroup = (owner: AnchorOwner, anchor: ReviewAnchor): IssueGroup => {
      const key = ownerGroupKey(owner);
      const existing = map.get(key);
      if (existing !== undefined) return existing;
      let group: IssueGroup;
      if (owner.type === 'case') {
        const change = changes.find((item) => item.key === owner.key);
        group = {
          id: key,
          ownerType: 'case',
          selectionKey: owner.key,
          kind: change?.kind ?? null,
          title: change === undefined ? anchor.file : getCaseTitle(change),
          path: alternativePath(change?.file, anchor.file),
          drafts: [],
          comments: [],
        };
      } else if (owner.type === 'dirMeta') {
        const meta = dirMetas.find((item) => item.key === owner.key);
        group = {
          id: key,
          ownerType: 'dirMeta',
          selectionKey: owner.key,
          kind: meta?.kind ?? null,
          title: t('diff.dirMeta.title'),
          path: alternativePath(meta?.file, anchor.file),
          drafts: [],
          comments: [],
        };
      } else if (owner.type === 'directory') {
        const dirLabel = owner.dir === '' ? t('review.target.root') : owner.dir;
        group = {
          id: key,
          ownerType: 'directory',
          selectionKey: dirSelectionKey(owner.dir),
          kind: null,
          title: t('review.target.directory', { dir: dirLabel }),
          path: directoryLabel(owner.dir, index),
          drafts: [],
          comments: [],
        };
      } else if (owner.type === 'round') {
        group = {
          id: key,
          ownerType: 'round',
          selectionKey: null,
          kind: null,
          title: t('review.target.round'),
          path: '',
          drafts: [],
          comments: [],
        };
      } else {
        group = {
          id: key,
          ownerType: 'none',
          selectionKey: null,
          kind: null,
          title: reviewAnchorTitle(anchor, t),
          path: anchor.file,
          drafts: [],
          comments: [],
        };
      }
      map.set(key, group);
      return group;
    };

    for (const draft of activeRound.drafts) {
      const owner = anchorOwner(draft.anchor, changes, dirMetas);
      ensureGroup(owner, draft.anchor).drafts.push(draft);
    }
    for (const comment of activeRound.comments) {
      const owner = anchorOwner(comment.anchor, changes, dirMetas);
      ensureGroup(owner, comment.anchor).comments.push(comment);
    }

    const order = new Map<string, number>();
    changes.forEach((change, position) => order.set(`case:${change.key}`, position));
    dirMetas.forEach((meta, position) => order.set(`dirMeta:${meta.key}`, changes.length + position));
    return [...map.values()].sort((a, b) => {
      const aOrder = order.get(a.id);
      const bOrder = order.get(b.id);
      if (aOrder !== undefined && bOrder !== undefined) return aOrder - bOrder;
      if (aOrder !== undefined) return -1;
      if (bOrder !== undefined) return 1;
      return 0;
    });
  }, [activeRound, changes, dirMetas, index, t]);

  const effectiveGroupId =
    selectedGroupId !== null && groups.some((group) => group.id === selectedGroupId)
      ? selectedGroupId
      : (groups[0]?.id ?? null);
  const activeGroup = groups.find((group) => group.id === effectiveGroupId) ?? null;
  const activeGroupCounts = activeGroup === null ? null : countThreads(activeGroup.drafts, activeGroup.comments);

  const uncommentedCount = useMemo(() => {
    if (activeRound === null || activeRound.history || activeRound.kind === 'history-drafts') return 0;
    const total = changes.length + dirMetas.length;
    const commented = groups.filter((group) => group.ownerType === 'case' || group.ownerType === 'dirMeta').length;
    return Math.max(0, total - commented);
  }, [activeRound, changes.length, dirMetas.length, groups]);

  const historyCount = historyRounds.length + (historyDrafts.length > 0 ? 1 : 0);

  const handleSelectRound = (id: string): void => {
    setSelectedRoundId(id);
    setSelectedGroupId(null);
  };

  const handleSelectGroup = (id: string): void => {
    setSelectedGroupId(id);
  };

  const handleSubmit = (): void => {
    void (async () => {
      try {
        await review.submit(summary);
        setSummary('');
        setSelectedGroupId(null);
        setSelectedRoundId(null);
      } catch {
        // The controller exposes the error state.
      }
    })();
  };

  const handleDeleteDraft = (id: string): void => {
    void review.removeDraft(id).catch(() => undefined);
  };

  if (payload === null) {
    return (
      <div className="issues-workspace">
        <div className="issues-panel-message">
          {state.status === 'error' ? (
            <ErrorCard title={t('diff.error.title')} message={state.message} />
          ) : state.status === 'loaded' && state.payload.ok === false ? (
            <ErrorCard title={t('diff.error.title')} message={state.payload.error || t('diff.error.failed')} />
          ) : (
            <LoadingState label={t('diff.loading')} />
          )}
        </div>
      </div>
    );
  }

  if (changes.length === 0 && dirMetas.length === 0) {
    return (
      <div className="issues-workspace">
        <div className="issues-panel-message">
          <div className="diff-empty panel-empty">
            <strong>{t('diff.empty.title')}</strong>
            <span>{t('diff.empty.description')}</span>
          </div>
        </div>
      </div>
    );
  }

  let detailEmptyText: string = t('issues.noGroups');
  if (activeRound === null) detailEmptyText = t('issues.emptyRound');
  else if (activeRound.kind === 'drafts' && activeRound.drafts.length === 0) {
    detailEmptyText = t('issues.emptyDrafts');
  } else if (activeRound.kind === 'history-drafts' && activeRound.drafts.length === 0) {
    detailEmptyText = t('issues.emptyHistoryDrafts');
  } else if (activeRound.kind === 'round' && activeRound.comments.length === 0) {
    detailEmptyText = t('issues.emptyRound');
  }

  const activeSelectionKey = activeGroup?.selectionKey ?? null;
  const detailTotal = activeGroup === null ? 0 : activeGroup.drafts.length + activeGroup.comments.length;

  return (
    <div className="issues-workspace">
      <header className="issues-toolbar">
        <p className="issues-range">{t('diff.resolvedRange', { base: payload.base, head: payload.head })}</p>
        <div className="issues-stats">
          <span className={`issues-stat is-draft${currentCounts.drafts === 0 ? ' is-zero' : ''}`}>
            {t('issues.statDrafts')}
            <strong>{currentCounts.drafts}</strong>
          </span>
          <span className={`issues-stat is-open${currentCounts.open === 0 ? ' is-zero' : ''}`}>
            {t('issues.statOpen')}
            <strong>{currentCounts.open}</strong>
          </span>
          <span className={`issues-stat is-resolved${currentCounts.resolved === 0 ? ' is-zero' : ''}`}>
            {t('issues.statResolved')}
            <strong>{currentCounts.resolved}</strong>
          </span>
          <span className={`issues-stat is-outdated${currentCounts.outdated === 0 ? ' is-zero' : ''}`}>
            {t('issues.statOutdated')}
            <strong>{currentCounts.outdated}</strong>
          </span>
          {review.busy && <span className="review-busy">{t('review.saving')}</span>}
        </div>
      </header>

      {review.error !== null && (
        <div className="review-error issues-error" role="alert">
          {review.error}
        </div>
      )}

      {review.state !== null && !review.enabled ? (
        <p className="issues-disabled" role="status">
          {t('issues.reviewDisabled')}
        </p>
      ) : (
        <div className="issues-columns">
          <section className="issues-column issues-rounds" aria-label={t('issues.roundsLabel')}>
            <div className="issues-col-head">
              <h3>{t('issues.roundsLabel')}</h3>
              <span className="section-count">{currentRounds.length + 1}</span>
            </div>
            <div className="issues-col-body">
              <ul className="issues-round-list">
                <RoundCard
                  id="drafts"
                  name={t('issues.currentDrafts')}
                  isDraft
                  history={false}
                  selected={effectiveRoundId === 'drafts'}
                  counts={countThreads(drafts, [])}
                  round={null}
                  onSelect={handleSelectRound}
                />
                {currentRounds.map((round) => (
                  <RoundCard
                    key={round.id}
                    id={round.id}
                    name={round.id}
                    isDraft={false}
                    history={false}
                    selected={effectiveRoundId === round.id}
                    counts={countThreads([], round.comments)}
                    round={round}
                    onSelect={handleSelectRound}
                  />
                ))}
              </ul>
              {historyCount > 0 && (
                <section className="issues-history">
                  <button
                    type="button"
                    className="issues-history-toggle"
                    aria-expanded={historyOpen}
                    onClick={() => setHistoryOpen((previous) => !previous)}
                  >
                    {historyOpen ? (
                      <ChevronDownIcon className="issues-history-chevron" />
                    ) : (
                      <ChevronRightIcon className="issues-history-chevron" />
                    )}
                    <span>{t('issues.historyTitle')}</span>
                    <span className="section-count">{historyCount}</span>
                  </button>
                  {historyOpen && (
                    <ul className="issues-round-list issues-round-history">
                      {historyDrafts.length > 0 && (
                        <RoundCard
                          id="history-drafts"
                          name={t('issues.historyDrafts')}
                          isDraft
                          history
                          selected={effectiveRoundId === 'history-drafts'}
                          counts={countThreads(historyDrafts, [])}
                          round={null}
                          onSelect={handleSelectRound}
                        />
                      )}
                      {historyRounds.map((round) => (
                        <RoundCard
                          key={round.id}
                          id={round.id}
                          name={round.id}
                          isDraft={false}
                          history
                          selected={effectiveRoundId === round.id}
                          counts={countThreads([], round.comments)}
                          round={round}
                          onSelect={handleSelectRound}
                        />
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </div>
          </section>

          <section className="issues-column issues-changes" aria-label={t('issues.changesLabel')}>
            <div className="issues-col-head">
              <h3>{t('issues.changesLabel')}</h3>
              <span className="section-count">{groups.length}</span>
            </div>
            <div className="issues-col-body">
              {groups.length === 0 ? (
                <p className="issues-empty">{detailEmptyText}</p>
              ) : (
                <ul className="issues-change-list">
                  {groups.map((group) => {
                    const counts = countThreads(group.drafts, group.comments);
                    const selected = group.id === effectiveGroupId;
                    return (
                      <li key={group.id}>
                        <button
                          type="button"
                          className={`issues-change-card${selected ? ' is-selected' : ''}`}
                          aria-pressed={selected}
                          onClick={() => handleSelectGroup(group.id)}
                        >
                          <span className="issues-change-main">
                            {group.kind === null ? (
                              <span className="issues-group-dot" aria-hidden="true" />
                            ) : (
                              <span
                                className={`diff-status-badge ${CHANGE_KIND_CLASS[group.kind]}`}
                                aria-label={t(CHANGE_KIND_LABEL_KEY[group.kind])}
                              >
                                {KIND_SHORT[group.kind]}
                              </span>
                            )}
                            <span className="issues-change-text">
                              <span className="issues-change-title">{group.title}</span>
                              {group.path !== '' && <span className="issues-group-path">{group.path}</span>}
                            </span>
                          </span>
                          <span className="issues-change-chips">
                            <CountChips counts={counts} />
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {uncommentedCount > 0 && (
                <p className="issues-uncommented">{t('issues.uncommented', { count: uncommentedCount })}</p>
              )}
            </div>
          </section>

          <section className="issues-column issues-comments" aria-label={t('issues.commentsLabel')}>
            <div className="issues-col-head">
              <h3>{t('issues.commentsLabel')}</h3>
              <span className="section-count">{detailTotal}</span>
            </div>
            {activeGroup !== null ? (
              <>
                <div className="issues-detail-head">
                  <div className="issues-detail-main">
                    {activeGroup.kind === null ? (
                      <span className="issues-group-dot" aria-hidden="true" />
                    ) : (
                      <span
                        className={`diff-status-badge ${CHANGE_KIND_CLASS[activeGroup.kind]}`}
                        aria-label={t(CHANGE_KIND_LABEL_KEY[activeGroup.kind])}
                      >
                        {KIND_SHORT[activeGroup.kind]}
                      </span>
                    )}
                    <div className="issues-detail-titles">
                      <h4>{activeGroup.title}</h4>
                      {activeGroup.path !== '' && <span className="issues-group-path">{activeGroup.path}</span>}
                    </div>
                  </div>
                  <div className="issues-detail-actions">
                    {activeGroupCounts !== null && <CountChips counts={activeGroupCounts} />}
                    {activeSelectionKey !== null && (
                      <button
                        type="button"
                        className="text-button issues-open-diff"
                        onClick={() => onOpenInDiff(activeSelectionKey)}
                      >
                        {t('issues.openChange')}
                      </button>
                    )}
                  </div>
                </div>
                <div className="issues-detail-body">
                  {activeRound?.kind === 'history-drafts' ? (
                    <ul className="review-list issues-thread-list">
                      {activeGroup.drafts.map((draft) => (
                        <li key={draft.id} className="review-draft">
                          <div className="review-comment-meta">
                            <span className="review-anchor">{reviewAnchorTitle(draft.anchor, t)}</span>
                            <span className="review-chip is-anchor-outdated" title={draft.rangeKey}>
                              {t('review.drafts.oldSnapshot')}
                            </span>
                          </div>
                          <p className="review-comment-body">{draft.body}</p>
                          <div className="review-actions">
                            <button
                              className="text-button"
                              type="button"
                              onClick={() => handleDeleteDraft(draft.id)}
                              disabled={review.busy}
                            >
                              {t('review.actions.delete')}
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <ul className="review-list issues-thread-list">
                      {activeGroup.drafts.map((draft) => (
                        <ReviewDraftCard key={`draft-${draft.id}`} draft={draft} showAnchor />
                      ))}
                      {activeGroup.comments.map((comment) => (
                        <ReviewCommentCard key={`comment-${comment.id}`} comment={comment} showAnchor />
                      ))}
                    </ul>
                  )}
                </div>
              </>
            ) : (
              <div className="issues-detail-body issues-detail-empty">
                <p className="issues-empty">{detailEmptyText}</p>
              </div>
            )}
            {activeRound?.kind === 'drafts' && drafts.length > 0 && (
              <footer className="issues-submit">
                <div className="issues-submit-head">
                  <span className="review-field-label">{t('issues.submitTitle')}</span>
                  <span className="section-count">{drafts.length}</span>
                </div>
                <textarea
                  className="review-textarea"
                  rows={2}
                  value={summary}
                  onChange={(event) => setSummary(event.target.value)}
                  placeholder={t('review.drafts.summaryPlaceholder')}
                  aria-label={t('review.drafts.summaryPlaceholder')}
                  disabled={review.busy || !review.enabled}
                />
                <button
                  className="primary-button review-primary issues-submit-button"
                  type="button"
                  onClick={handleSubmit}
                  disabled={review.busy || drafts.length === 0 || !review.enabled}
                >
                  {t('review.drafts.submit', { count: drafts.length })}
                </button>
              </footer>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function alternativePath(preferred: string | undefined, fallback: string): string {
  if (preferred !== undefined && preferred !== '') return preferred;
  return fallback;
}
