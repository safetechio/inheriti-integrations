import type { CustodyClaim } from '../models/custody-claim.js';

export interface CustodyConfirmationClient {
  /** Resolve once Business records the confirmation. Retrying the same claim must be idempotent. */
  confirm(claim: CustodyClaim): Promise<void>;
}
