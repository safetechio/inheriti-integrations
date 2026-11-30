import type { CustodyClaim } from './custody-claim.js';

export type OrganizationKeyClaimStatus = 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'HANDED_OFF' | 'CONFIRMED';

export class OrganizationKeyClaim {
  readonly status: OrganizationKeyClaimStatus;

  constructor(readonly claim: CustodyClaim, status: string, readonly expiresAt: Date) {
    claim.requireOrganizationKey();
    if (!Number.isFinite(expiresAt.getTime())) throw new Error('Invalid Organisation Key claim expiry.');
    if (status !== 'REQUESTED' && status !== 'APPROVED' && status !== 'REJECTED'
      && status !== 'HANDED_OFF' && status !== 'CONFIRMED') throw new Error('Invalid Organisation Key claim status.');
    this.status = status;
  }
}
