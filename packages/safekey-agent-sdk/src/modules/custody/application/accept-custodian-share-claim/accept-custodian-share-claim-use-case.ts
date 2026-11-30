import type { CustodyClaim } from '../../domain/models/custody-claim.js';
import type { SealedCustodianShare } from '../../domain/models/sealed-custodian-share.js';
import type { CustodyAcceptance } from '../../domain/services/custody-acceptance.js';
import type { CustodianShareClaimRecipient } from '../../domain/services/custodian-share-claim-recipient.js';
import type { ConfirmCustodyClaim } from '../confirm-custody-claim/confirm-custody-claim-use-case.js';

export class AcceptCustodianShareClaimUseCase {
  constructor(
    private readonly recipient: CustodianShareClaimRecipient,
    private readonly custody: CustodyAcceptance,
    private readonly confirm: Pick<ConfirmCustodyClaim, 'execute'>,
  ) {}

  async execute(claim: CustodyClaim, sealed: SealedCustodianShare): Promise<void> {
    claim.requireCustodianShare();
    const material = await this.recipient.openCustodianShare(sealed, claim);
    try {
      await this.custody.execute(claim, material);
    } finally {
      material.clear();
    }
    await this.confirm.execute(claim);
  }
}
