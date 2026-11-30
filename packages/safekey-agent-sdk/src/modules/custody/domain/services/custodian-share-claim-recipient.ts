import type { CustodyClaim } from '../models/custody-claim.js';
import type { CustodyMaterial } from '../models/custody-material.js';
import type { SealedCustodianShare } from '../models/sealed-custodian-share.js';

export interface CustodianShareClaimRecipient {
  openCustodianShare(sealed: SealedCustodianShare, claim: CustodyClaim): Promise<CustodyMaterial>;
}
