import type { CustodyClaim } from '../models/custody-claim.js';
import type { CustodyMaterial } from '../models/custody-material.js';
import type { StoredCustodyClaim } from '../models/stored-custody-claim.js';

export interface CustodyEncryption {
  seal(claim: CustodyClaim, material: CustodyMaterial): Promise<StoredCustodyClaim>;
  open(claim: CustodyClaim, record: StoredCustodyClaim): Promise<CustodyMaterial>;
}
