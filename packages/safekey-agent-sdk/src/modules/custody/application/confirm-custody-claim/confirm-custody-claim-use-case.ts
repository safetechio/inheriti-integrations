import type { CustodyAcceptance } from '../../domain/services/custody-acceptance.js';
import type { CustodyStore } from '../../domain/repositories/custody-store.js';
import type { CustodyClaim } from '../../domain/models/custody-claim.js';
import type { CustodyConfirmationClient } from '../../domain/services/custody-confirmation-client.js';

export class ConfirmCustodyClaim {
  constructor(
    private readonly store: CustodyStore,
    private readonly custody: CustodyAcceptance,
    private readonly client: CustodyConfirmationClient,
  ) {}

  async execute(claim: CustodyClaim): Promise<void> {
    const receipt = await this.custody.execute(claim);
    if (receipt.confirmation === 'confirmed') return;

    await this.client.confirm(claim);
    await this.store.confirm(claim);
  }
}
