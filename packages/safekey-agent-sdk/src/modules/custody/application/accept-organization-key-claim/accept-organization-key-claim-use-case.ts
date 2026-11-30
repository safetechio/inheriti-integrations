import type { OrganizationKeyClaimRecipient } from '../../domain/services/organization-key-claim-recipient.js';
import type { CustodyAcceptance } from '../../domain/services/custody-acceptance.js';
import type { CustodyClaim } from '../../domain/models/custody-claim.js';
import type { SealedOrganizationKey } from '../../domain/models/sealed-organization-key.js';

export class AcceptOrganizationKeyClaimUseCase {
  constructor(
    private readonly recipient: OrganizationKeyClaimRecipient,
    private readonly custody: CustodyAcceptance,
  ) {}

  async execute(claim: CustodyClaim, sealedOrganizationKey: SealedOrganizationKey): Promise<void> {
    claim.requireOrganizationKey();
    const material = await this.recipient.openOrganizationKey(sealedOrganizationKey, claim);
    try {
      claim.verifyOrganizationKey(material);
      await this.custody.execute(claim, material);
    } finally {
      material.clear();
    }
  }
}
