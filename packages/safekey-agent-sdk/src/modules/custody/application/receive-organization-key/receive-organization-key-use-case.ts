import type { CustodyClaim } from '../../domain/models/custody-claim.js';
import type { OrganizationKeyCustodyClient } from '../../domain/services/organization-key-custody-client.js';
import type { AcceptOrganizationKeyClaimUseCase } from '../accept-organization-key-claim/accept-organization-key-claim-use-case.js';
import type { ConfirmCustodyClaim } from '../confirm-custody-claim/confirm-custody-claim-use-case.js';

export class ReceiveOrganizationKeyUseCase {
  constructor(
    private readonly custody: Pick<OrganizationKeyCustodyClient, 'receive'>,
    private readonly accept: Pick<AcceptOrganizationKeyClaimUseCase, 'execute'>,
    private readonly confirm: Pick<ConfirmCustodyClaim, 'execute'>,
  ) {}

  async execute(claim: CustodyClaim, signal?: AbortSignal): Promise<boolean> {
    claim.requireOrganizationKey();
    const material = await this.custody.receive(claim, signal);
    if (!material) return false;
    await this.accept.execute(claim, material);
    await this.confirm.execute(claim);
    return true;
  }
}
