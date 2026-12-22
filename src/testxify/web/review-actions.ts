import type { ReviewCommentStatus } from './types.ts';

export type ReviewCommentAction = 'resolve' | 'reopen';

/** Actions a human can take on a review comment in each flow status. */
export function commentActions(status: ReviewCommentStatus): ReviewCommentAction[] {
  const actions: ReviewCommentAction[] = [];
  if (status !== 'resolved') actions.push('resolve');
  if (status === 'resolved' || status === 'replied') actions.push('reopen');
  return actions;
}
