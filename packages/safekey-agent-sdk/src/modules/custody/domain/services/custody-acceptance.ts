import type { CustodyClaim } from '../models/custody-claim.js';
import type { CustodyMaterial } from '../models/custody-material.js';
import type { CustodyConfirmation } from '../models/stored-custody-claim.js';

export interface CustodyAcceptance {
  execute(claim: CustodyClaim, material?: CustodyMaterial): Promise<{ confirmation: CustodyConfirmation }>;
}
