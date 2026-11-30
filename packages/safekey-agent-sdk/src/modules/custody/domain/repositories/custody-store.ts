import type { CustodyClaim } from '../models/custody-claim.js';
import type { CustodyClaimPrimitives } from '../models/custody-claim-primitives.js';
import type { StoredCustodyClaim } from '../models/stored-custody-claim.js';

export type CustodyInstallationScope = Pick<CustodyClaimPrimitives,
  'organizationId' | 'memberId' | 'installationId' | 'installationRevision'>;

export interface PendingCustodyConfirmation {
  claim: CustodyClaim;
  context: string;
}

export interface CustodyStore {
  read(claim: CustodyClaim): Promise<StoredCustodyClaim | undefined>;
  /** Atomically commit the protected record and its optional receipt context, or preserve the existing record. */
  insertIfAbsent(claim: CustodyClaim, record: StoredCustodyClaim, confirmationContext?: string): Promise<void>;
  /** Return only pending receipts for this installation revision, when supported by the adapter. */
  pendingConfirmations?(scope: CustodyInstallationScope): Promise<readonly PendingCustodyConfirmation[]>;
  /** Mark the record confirmed without altering its encrypted material. */
  confirm(claim: CustodyClaim): Promise<void>;
}
