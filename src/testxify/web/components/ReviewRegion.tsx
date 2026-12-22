import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useOptionalReview } from '../review-context.tsx';
import { reviewTargetKey, anchorLabel } from '../review-targets.ts';
import type { ReviewAnchor } from '../types.ts';
import { CommentIcon } from '../icons.tsx';
import { ReviewThreadList } from './ReviewCards.tsx';

type RegionTag = 'div' | 'section' | 'header' | 'article' | 'li' | 'span' | 'p' | 'h2' | 'dd' | 'dl';

export interface ReviewAnchorState {
  enabled: boolean;
  total: number;
  openCount: number;
  isActive: boolean;
  onContextMenu: ((event: ReactMouseEvent<HTMLElement>) => void) | undefined;
}

export function useReviewAnchor(anchor: ReviewAnchor): ReviewAnchorState {
  const review = useOptionalReview();
  const enabled = review !== null && review.enabled;
  const threads = enabled ? review.threadsFor(anchor) : null;
  const total = threads === null ? 0 : threads.drafts.length + threads.comments.length;
  const openCount =
    threads === null
      ? 0
      : threads.drafts.length + threads.comments.filter((comment) => comment.status !== 'resolved').length;
  const isActive =
    enabled && review.overlay !== null && reviewTargetKey(review.overlay.anchor) === reviewTargetKey(anchor);

  const onContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (review === null || !review.enabled) return;
      event.preventDefault();
      event.stopPropagation();
      review.openOverlay(anchor, { point: { x: event.clientX, y: event.clientY } }, { mode: 'composer' });
    },
    [review, anchor],
  );

  return {
    enabled,
    total,
    openCount,
    isActive,
    onContextMenu: enabled ? onContextMenu : undefined,
  };
}

interface ReviewTriggerProps {
  anchor: ReviewAnchor;
  className?: string;
  compact?: boolean;
}

export function ReviewTrigger({ anchor, className, compact = false }: ReviewTriggerProps) {
  const { t } = useTranslation();
  const review = useOptionalReview();
  const state = useReviewAnchor(anchor);
  if (review === null || !state.enabled) return null;

  const target = anchorLabel(anchor, t);
  const label =
    state.total > 0
      ? t('review.region.threads', { target, count: state.total })
      : t('review.region.comment', { target });
  const count = state.openCount > 0 ? state.openCount : state.total > 0 ? state.total : undefined;

  const handleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (review === null || !review.enabled) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    review.openOverlay(
      anchor,
      { rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom } },
      { mode: state.total > 0 ? 'threads' : 'composer' },
    );
  };

  const classes = [
    'review-region-trigger',
    compact ? 'is-compact' : '',
    state.total > 0 ? 'has-threads' : '',
    state.isActive ? 'is-active' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type="button"
      className={classes}
      title={label}
      aria-label={label}
      aria-haspopup="dialog"
      data-count={count === undefined ? undefined : String(count)}
      onClick={handleClick}
    >
      <CommentIcon className="review-region-trigger-icon" />
    </button>
  );
}

interface ReviewRegionProps {
  anchor: ReviewAnchor;
  as?: RegionTag;
  className?: string;
  children: ReactNode;
  compact?: boolean;
  showTrigger?: boolean;
  highlight?: boolean;
  inlineThread?: boolean;
}

export function ReviewRegion({
  anchor,
  as = 'div',
  className,
  children,
  compact = false,
  showTrigger = true,
  highlight = true,
  inlineThread = true,
}: ReviewRegionProps) {
  const { t } = useTranslation();
  const review = useOptionalReview();
  const state = useReviewAnchor(anchor);
  const [expanded, setExpanded] = useState(true);
  const previousTotalRef = useRef(state.total);

  useEffect(() => {
    if (state.total > previousTotalRef.current) setExpanded(true);
    previousTotalRef.current = state.total;
  }, [state.total]);

  const Tag = as;
  const hasThreads = state.enabled && state.total > 0;
  const triggerVisible = state.enabled && showTrigger;
  const canInline = triggerVisible && inlineThread && !compact;
  const showInlineThread = canInline && hasThreads && expanded;
  const target = anchorLabel(anchor, t);
  const classes = [
    className ?? '',
    state.enabled && highlight ? 'review-region' : '',
    state.enabled && highlight && state.isActive ? 'is-active' : '',
    state.enabled && highlight && state.total > 0 ? 'has-threads' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const openOverlayAt = (element: HTMLElement, mode: 'composer' | 'threads'): void => {
    if (review === null || !review.enabled) return;
    const rect = element.getBoundingClientRect();
    review.openOverlay(
      anchor,
      { rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom } },
      { mode },
    );
  };

  const handleTriggerClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (review === null || !review.enabled) return;
    event.preventDefault();
    event.stopPropagation();
    if (state.total > 0) {
      if (canInline) {
        setExpanded((previous) => !previous);
      } else {
        openOverlayAt(event.currentTarget, 'threads');
      }
      return;
    }
    openOverlayAt(event.currentTarget, 'composer');
  };

  const triggerLabel = hasThreads
    ? canInline && expanded
      ? t('review.region.hideThreads', { target })
      : t('review.region.threads', { target, count: state.total })
    : t('review.region.comment', { target });
  const count = state.openCount > 0 ? state.openCount : state.total > 0 ? state.total : undefined;
  const toggleInline = canInline && hasThreads;
  const triggerClasses = [
    'review-region-trigger',
    compact ? 'is-compact' : '',
    hasThreads ? 'has-threads' : '',
    state.isActive ? 'is-active' : '',
    toggleInline && expanded ? 'is-expanded' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const element = (
    <Tag
      className={classes === '' ? undefined : classes}
      {...(state.onContextMenu === undefined ? {} : { onContextMenu: state.onContextMenu })}
    >
      {children}
      {triggerVisible ? (
        <button
          type="button"
          className={triggerClasses}
          title={triggerLabel}
          aria-label={triggerLabel}
          {...(toggleInline ? { 'aria-expanded': expanded } : { 'aria-haspopup': 'dialog' as const })}
          data-count={count === undefined ? undefined : String(count)}
          onClick={handleTriggerClick}
        >
          <CommentIcon className="review-region-trigger-icon" />
        </button>
      ) : null}
    </Tag>
  );

  if (!showInlineThread) return element;

  return (
    <>
      {element}
      <div className="review-inline-thread" role="region" aria-label={t('review.threads.title', { target })}>
        <div className="review-inline-thread-head">
          <span className="review-inline-thread-title">
            {t('review.threads.title', { target })}
            <span className="section-count">{state.total}</span>
          </span>
          <div className="review-inline-thread-actions">
            <button
              type="button"
              className="text-button review-inline-add"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                openOverlayAt(event.currentTarget, 'composer');
              }}
              disabled={review?.busy === true}
            >
              {t('review.overlay.addComment')}
            </button>
            <button
              type="button"
              className="text-button review-inline-hide"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setExpanded(false);
              }}
            >
              {t('review.threads.hide')}
            </button>
          </div>
        </div>
        <ReviewThreadList anchor={anchor} />
      </div>
    </>
  );
}
