import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useOptionalReview, useReview } from '../review-context.tsx';
import { commentActions } from '../review-actions.ts';
import { anchorLabel } from '../review-targets.ts';
import type {
  ReviewAnchor,
  ReviewAnchorStatus,
  ReviewComment,
  ReviewCommentStatus,
  ReviewDraft,
  ReviewReplyOutcome,
  ReviewRound,
  ReviewRoundStatus,
} from '../types.ts';
import { CloseIcon } from '../icons.tsx';

type TFunction = ReturnType<typeof useTranslation>['t'];

export const CATEGORY_OPTIONS = ['coverage', 'expectation', 'step', 'style', 'question', 'other'] as const;
export const SEVERITY_OPTIONS = ['low', 'medium', 'high'] as const;

const CATEGORY_LABEL_KEY: Record<
  string,
  | 'review.category.coverage'
  | 'review.category.expectation'
  | 'review.category.step'
  | 'review.category.style'
  | 'review.category.question'
  | 'review.category.other'
> = {
  coverage: 'review.category.coverage',
  expectation: 'review.category.expectation',
  step: 'review.category.step',
  style: 'review.category.style',
  question: 'review.category.question',
  other: 'review.category.other',
};

const SEVERITY_LABEL_KEY: Record<string, 'review.severity.low' | 'review.severity.medium' | 'review.severity.high'> = {
  low: 'review.severity.low',
  medium: 'review.severity.medium',
  high: 'review.severity.high',
};

type StatusLabelKey =
  | 'review.statuses.submitted'
  | 'review.statuses.claimed'
  | 'review.statuses.replied'
  | 'review.statuses.closed'
  | 'review.statuses.resolved'
  | 'review.statuses.reopened';

export const STATUS_LABEL_KEY: Record<ReviewCommentStatus | ReviewRoundStatus, StatusLabelKey> = {
  submitted: 'review.statuses.submitted',
  claimed: 'review.statuses.claimed',
  replied: 'review.statuses.replied',
  closed: 'review.statuses.closed',
  resolved: 'review.statuses.resolved',
  reopened: 'review.statuses.reopened',
};

export const ANCHOR_STATUS_LABEL_KEY: Record<
  ReviewAnchorStatus,
  | 'review.anchorStatus.valid'
  | 'review.anchorStatus.changed'
  | 'review.anchorStatus.relocated'
  | 'review.anchorStatus.outdated'
> = {
  valid: 'review.anchorStatus.valid',
  changed: 'review.anchorStatus.changed',
  relocated: 'review.anchorStatus.relocated',
  outdated: 'review.anchorStatus.outdated',
};

export const OUTCOME_LABEL_KEY: Record<
  ReviewReplyOutcome,
  'review.outcome.addressed' | 'review.outcome.needsInfo' | 'review.outcome.declined'
> = {
  addressed: 'review.outcome.addressed',
  'needs-info': 'review.outcome.needsInfo',
  declined: 'review.outcome.declined',
};

export function categoryLabel(value: string, t: TFunction): string {
  return t(CATEGORY_LABEL_KEY[value] ?? 'review.category.other');
}

export function severityLabel(value: string, t: TFunction): string {
  return t(SEVERITY_LABEL_KEY[value] ?? 'review.severity.low');
}

export function reviewAnchorTitle(anchor: ReviewAnchor, t: TFunction): string {
  if (anchor.kind === 'round') return t('review.target.round');
  if (anchor.kind === 'dir') {
    const dir = anchor.dir === undefined || anchor.dir === '' ? t('review.target.root') : anchor.dir;
    if (anchor.field === undefined) return t('review.target.directory', { dir });
    return t('review.target.directoryField', { dir, field: anchor.field });
  }
  return `${anchorLabel(anchor, t)} · ${anchor.file}`;
}

interface ReviewDraftCardProps {
  draft: ReviewDraft;
  showAnchor?: boolean;
}

export function ReviewDraftCard({ draft, showAnchor = false }: ReviewDraftCardProps) {
  const { t } = useTranslation();
  const review = useReview();
  const [editing, setEditing] = useState(false);
  const [editBody, setEditBody] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editSeverity, setEditSeverity] = useState('');

  const startEdit = (): void => {
    setEditBody(draft.body);
    setEditCategory(draft.category ?? '');
    setEditSeverity(draft.severity ?? '');
    setEditing(true);
  };

  const handleSave = (): void => {
    const trimmed = editBody.trim();
    if (trimmed === '') return;
    void (async () => {
      try {
        await review.updateDraft({
          id: draft.id,
          body: trimmed,
          category: editCategory,
          severity: editSeverity,
        });
        setEditing(false);
      } catch {
        // The controller exposes the error state.
      }
    })();
  };

  const handleDelete = (): void => {
    void review.removeDraft(draft.id).catch(() => undefined);
  };

  return (
    <li className={`review-draft${editing ? ' is-editing' : ''}`}>
      {editing ? (
        <div className="review-edit">
          <div className="review-comment-meta">
            {showAnchor && <span className="review-anchor">{reviewAnchorTitle(draft.anchor, t)}</span>}
            <span className="review-chip">{t('review.overlay.draft')}</span>
          </div>
          <textarea
            className="review-textarea"
            rows={3}
            value={editBody}
            onChange={(event) => setEditBody(event.target.value)}
            aria-label={t('review.composer.placeholder')}
            disabled={review.busy}
          />
          <div className="review-composer-row">
            <select
              className="review-select"
              aria-label={t('review.composer.category')}
              value={editCategory}
              onChange={(event) => setEditCategory(event.target.value)}
              disabled={review.busy}
            >
              <option value="">{t('review.composer.noCategory')}</option>
              {CATEGORY_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {categoryLabel(value, t)}
                </option>
              ))}
            </select>
            <select
              className="review-select"
              aria-label={t('review.composer.severity')}
              value={editSeverity}
              onChange={(event) => setEditSeverity(event.target.value)}
              disabled={review.busy}
            >
              <option value="">{t('review.composer.noSeverity')}</option>
              {SEVERITY_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {severityLabel(value, t)}
                </option>
              ))}
            </select>
            <button
              className="primary-button review-primary"
              type="button"
              onClick={handleSave}
              disabled={review.busy || editBody.trim() === ''}
            >
              {t('review.actions.save')}
            </button>
            <button className="text-button" type="button" onClick={() => setEditing(false)} disabled={review.busy}>
              {t('review.actions.cancel')}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="review-comment-meta">
            {showAnchor && <span className="review-anchor">{reviewAnchorTitle(draft.anchor, t)}</span>}
            <span className="review-chip">{t('review.overlay.draft')}</span>
            {draft.category !== undefined && <span className="review-chip">{categoryLabel(draft.category, t)}</span>}
            {draft.severity !== undefined && (
              <span className={`review-chip is-severity-${draft.severity}`}>{severityLabel(draft.severity, t)}</span>
            )}
          </div>
          <p className="review-comment-body">{draft.body}</p>
          <div className="review-actions">
            <button className="text-button" type="button" onClick={startEdit} disabled={review.busy}>
              {t('review.actions.edit')}
            </button>
            <button className="text-button" type="button" onClick={handleDelete} disabled={review.busy}>
              {t('review.actions.delete')}
            </button>
          </div>
        </>
      )}
    </li>
  );
}

interface ReviewCommentCardProps {
  comment: ReviewComment;
  showAnchor?: boolean;
}

export function ReviewCommentCard({ comment, showAnchor = false }: ReviewCommentCardProps) {
  const { t } = useTranslation();
  const review = useReview();
  const actions = commentActions(comment.status);

  const handleConfirm = (action: 'resolve' | 'reopen'): void => {
    void review.confirm(comment.id, action).catch(() => undefined);
  };

  return (
    <li className={`review-comment is-${comment.status}`}>
      <div className="review-comment-meta">
        {showAnchor && <span className="review-anchor">{reviewAnchorTitle(comment.anchor, t)}</span>}
        <span className={`review-status is-${comment.status}`}>{t(STATUS_LABEL_KEY[comment.status])}</span>
        {comment.anchorStatus !== 'valid' && (
          <span className={`review-chip is-anchor-${comment.anchorStatus}`}>
            {t(ANCHOR_STATUS_LABEL_KEY[comment.anchorStatus])}
          </span>
        )}
        {comment.category !== undefined && <span className="review-chip">{categoryLabel(comment.category, t)}</span>}
        {comment.severity !== undefined && (
          <span className={`review-chip is-severity-${comment.severity}`}>{severityLabel(comment.severity, t)}</span>
        )}
      </div>
      <p className="review-comment-body">{comment.body}</p>
      {comment.replies.length > 0 && (
        <ul className="review-replies">
          {comment.replies.map((reply) => (
            <li key={reply.id} className="review-reply">
              <div className="review-comment-meta">
                <span className={`review-outcome is-${reply.outcome}`}>{t(OUTCOME_LABEL_KEY[reply.outcome])}</span>
                <span className="review-reply-author">{reply.author}</span>
              </div>
              <p className="review-comment-body">{reply.summary}</p>
              {reply.changedFiles.length > 0 && (
                <p className="review-reply-files">
                  {t('review.replies.changedFiles', { files: reply.changedFiles.join(', ') })}
                </p>
              )}
              {reply.changedCases.length > 0 && (
                <p className="review-reply-files">
                  {t('review.replies.changedCases', { cases: reply.changedCases.join(', ') })}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {(actions.includes('resolve') || actions.includes('reopen')) && (
        <div className="review-actions">
          {actions.includes('resolve') && (
            <button
              className="primary-button review-primary review-confirm"
              type="button"
              onClick={() => handleConfirm('resolve')}
              disabled={review.busy}
            >
              {t('review.actions.resolve')}
            </button>
          )}
          {actions.includes('reopen') && (
            <button
              className="text-button"
              type="button"
              onClick={() => handleConfirm('reopen')}
              disabled={review.busy}
            >
              {t('review.actions.reopen')}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

interface ReviewRoundCardProps {
  round: ReviewRound;
  showAnchor?: boolean;
}

export function ReviewRoundCard({ round, showAnchor = false }: ReviewRoundCardProps) {
  const { t } = useTranslation();
  return (
    <div className="review-card review-round-card">
      <div className="review-card-header">
        <h4>
          {round.id}
          <span className={`review-status is-${round.status}`}>{t(STATUS_LABEL_KEY[round.status])}</span>
        </h4>
        <span className="review-round-range">{round.range}</span>
      </div>
      {round.summary !== '' && <p className="review-round-summary">{round.summary}</p>}
      {round.claimed !== undefined && (
        <p className="review-round-claim">{t('review.round.claimedBy', { agent: round.claimed.by })}</p>
      )}
      <ul className="review-list">
        {round.comments.map((comment) => (
          <ReviewCommentCard key={comment.id} comment={comment} showAnchor={showAnchor} />
        ))}
      </ul>
    </div>
  );
}

interface ReviewThreadListProps {
  anchor: ReviewAnchor;
  showAnchor?: boolean;
  emptyText?: string;
}

export function ReviewThreadList({ anchor, showAnchor = false, emptyText }: ReviewThreadListProps) {
  const { t } = useTranslation();
  const review = useReview();
  const threads = review.threadsFor(anchor);
  if (threads.drafts.length === 0 && threads.comments.length === 0) {
    return <p className="review-empty">{emptyText ?? t('review.threads.empty')}</p>;
  }
  return (
    <ul className="review-list">
      {threads.drafts.map((draft) => (
        <ReviewDraftCard key={`draft-${draft.id}`} draft={draft} showAnchor={showAnchor} />
      ))}
      {threads.comments.map((comment) => (
        <ReviewCommentCard key={`comment-${comment.id}`} comment={comment} showAnchor={showAnchor} />
      ))}
    </ul>
  );
}

const OVERLAY_MARGIN = 12;
const OVERLAY_GAP = 8;

export function ReviewOverlay() {
  const { t } = useTranslation();
  const review = useOptionalReview();
  const overlay = review?.overlay ?? null;
  const anchor = overlay?.anchor ?? null;
  const [body, setBody] = useState('');
  const [category, setCategory] = useState('');
  const [severity, setSeverity] = useState('');
  const [showComposer, setShowComposer] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const threads = review !== null && anchor !== null ? review.threadsFor(anchor) : null;
  const total = threads === null ? 0 : threads.drafts.length + threads.comments.length;
  const closeOverlay = review?.closeOverlay;

  useEffect(() => {
    if (overlay === null) return;
    setBody('');
    setCategory('');
    setSeverity('');
    setShowComposer(overlay.mode === 'composer');
  }, [overlay]);

  useEffect(() => {
    if (overlay === null || closeOverlay === undefined) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeOverlay();
    };
    const handlePointerDown = (event: PointerEvent) => {
      if (panelRef.current !== null && panelRef.current.contains(event.target as Node)) return;
      closeOverlay();
    };
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [overlay, closeOverlay]);

  useEffect(() => {
    if (overlay !== null && showComposer) textareaRef.current?.focus();
  }, [overlay, showComposer]);

  const reposition = useCallback(() => {
    const el = panelRef.current;
    if (el === null || overlay === null) return;
    const rect = el.getBoundingClientRect();
    const width = rect.width;
    const height = rect.height;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    let left: number;
    let top: number;
    const { point, rect: target } = overlay.placement;
    if (point !== undefined) {
      left = point.x + OVERLAY_GAP;
      top = point.y + OVERLAY_GAP;
    } else if (target !== undefined) {
      left = target.right + OVERLAY_GAP;
      top = target.top;
      if (left + width > viewportWidth - OVERLAY_MARGIN) {
        left = Math.max(OVERLAY_MARGIN, target.right - width);
        top = target.bottom + OVERLAY_GAP;
      }
    } else {
      left = viewportWidth - width - OVERLAY_MARGIN;
      top = OVERLAY_MARGIN;
    }
    left = Math.min(Math.max(OVERLAY_MARGIN, left), Math.max(OVERLAY_MARGIN, viewportWidth - width - OVERLAY_MARGIN));
    top = Math.min(Math.max(OVERLAY_MARGIN, top), Math.max(OVERLAY_MARGIN, viewportHeight - height - OVERLAY_MARGIN));
    setPosition({ left, top });
  }, [overlay, total, showComposer]);

  useLayoutEffect(() => {
    if (overlay === null) {
      setPosition(null);
      return;
    }
    reposition();
  }, [overlay, reposition]);

  useEffect(() => {
    if (overlay === null) return;
    const handleResize = () => reposition();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [overlay, reposition]);

  if (review === null || overlay === null || anchor === null || !review.enabled) return null;

  const targetTitle = reviewAnchorTitle(anchor, t);
  const handleSubmit = (): void => {
    const trimmed = body.trim();
    if (trimmed === '') return;
    void (async () => {
      try {
        await review.addDraft({
          anchor,
          body: trimmed,
          ...(category === '' ? {} : { category }),
          ...(severity === '' ? {} : { severity }),
        });
        setBody('');
        setCategory('');
        setSeverity('');
        setShowComposer(false);
      } catch {
        // The controller exposes the error state.
      }
    })();
  };

  return createPortal(
    <div
      ref={panelRef}
      className="review-overlay"
      role="dialog"
      aria-label={t('review.overlay.title', { target: targetTitle })}
      style={{
        left: position?.left ?? 0,
        top: position?.top ?? 0,
        visibility: position === null ? 'hidden' : 'visible',
      }}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <header className="review-overlay-header">
        <div className="review-overlay-title">
          <span className="review-overlay-eyebrow">{t('review.overlay.eyebrow')}</span>
          <span className="review-overlay-target">{targetTitle}</span>
        </div>
        <button
          className="icon-button review-overlay-close"
          type="button"
          title={t('review.actions.close')}
          aria-label={t('review.actions.close')}
          onClick={review.closeOverlay}
        >
          <CloseIcon className="icon-button-glyph" />
        </button>
      </header>
      <div className="review-overlay-body">
        {review.error !== null && (
          <div className="review-error" role="alert">
            {review.error}
          </div>
        )}
        {threads !== null && total > 0 && (
          <ul className="review-list">
            {threads.drafts.map((draft) => (
              <ReviewDraftCard key={`draft-${draft.id}`} draft={draft} />
            ))}
            {threads.comments.map((comment) => (
              <ReviewCommentCard key={`comment-${comment.id}`} comment={comment} />
            ))}
          </ul>
        )}
        {!showComposer && (
          <button
            className="text-button review-overlay-add"
            type="button"
            onClick={() => setShowComposer(true)}
            disabled={review.busy}
          >
            {t('review.overlay.addComment')}
          </button>
        )}
        {showComposer && (
          <div className="review-composer">
            <textarea
              ref={textareaRef}
              className="review-textarea"
              rows={3}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              placeholder={t('review.composer.placeholder')}
              aria-label={t('review.composer.placeholder')}
              disabled={review.busy}
            />
            <div className="review-composer-row">
              <select
                className="review-select"
                aria-label={t('review.composer.category')}
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                disabled={review.busy}
              >
                <option value="">{t('review.composer.noCategory')}</option>
                {CATEGORY_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {categoryLabel(value, t)}
                  </option>
                ))}
              </select>
              <select
                className="review-select"
                aria-label={t('review.composer.severity')}
                value={severity}
                onChange={(event) => setSeverity(event.target.value)}
                disabled={review.busy}
              >
                <option value="">{t('review.composer.noSeverity')}</option>
                {SEVERITY_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {severityLabel(value, t)}
                  </option>
                ))}
              </select>
              <button
                className="primary-button review-primary"
                type="button"
                onClick={handleSubmit}
                disabled={review.busy || body.trim() === ''}
              >
                {t('review.composer.addDraft')}
              </button>
            </div>
          </div>
        )}
        {review.busy && <span className="review-busy">{t('review.saving')}</span>}
      </div>
    </div>,
    document.body,
  );
}
