import type { AssetReviewStatus } from '../types';

const badges = {
  ready: { label: 'Ready', tone: 'primary', icon: 'check' },
  issues: { label: 'Issues', tone: 'danger', icon: 'circle-exclamation' },
  accepted: { label: 'Accepted', tone: 'success', icon: 'circle-check' },
  excluded: { label: 'Excluded', tone: 'neutral', icon: 'ban' },
} as const;

export function getReviewStatusBadge(status: AssetReviewStatus, hasIssues: boolean) {
  if (status === 'excluded') return badges.excluded;
  if (hasIssues) return badges.issues;
  return status === 'accepted' ? badges.accepted : badges.ready;
}
