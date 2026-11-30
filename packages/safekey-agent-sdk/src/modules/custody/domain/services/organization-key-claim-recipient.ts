import type { CustodyClaim } from '../models/custody-claim.js';
import type { CustodyMaterial } from '../models/custody-material.js';
import type { SealedOrganizationKey } from '../models/sealed-organization-key.js';

export interface OrganizationKeyClaimRecipient {
  openOrganizationKey(sealed: SealedOrganizationKey, claim: CustodyClaim): Promise<CustodyMaterial>;
}
