import type { CustodyClaim } from '../models/custody-claim.js';
import type { OrganizationKeyClaim } from '../models/organization-key-claim.js';
import type { SealedOrganizationKey } from '../models/sealed-organization-key.js';
import type { CustodyConfirmationClient } from './custody-confirmation-client.js';

export interface OrganizationKeyCustodyClient extends CustodyConfirmationClient {
  list(): Promise<ReadonlyArray<OrganizationKeyClaim>>;
  decide(claim: CustodyClaim, approved: boolean): Promise<void>;
  receive(claim: CustodyClaim, signal?: AbortSignal): Promise<SealedOrganizationKey | undefined>;
}
