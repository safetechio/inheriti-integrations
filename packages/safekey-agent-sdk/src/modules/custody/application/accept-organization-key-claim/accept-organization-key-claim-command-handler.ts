import { CustodyClaim } from '../../domain/models/custody-claim.js';
import { SealedOrganizationKey } from '../../domain/models/sealed-organization-key.js';
import type { AcceptOrganizationKeyClaimCommand } from './accept-organization-key-claim-command.js';
import type { AcceptOrganizationKeyClaimUseCase } from './accept-organization-key-claim-use-case.js';

export class AcceptOrganizationKeyClaimCommandHandler {
  constructor(private readonly useCase: AcceptOrganizationKeyClaimUseCase) {}

  async handle(command: AcceptOrganizationKeyClaimCommand): Promise<void> {
    await this.useCase.execute(CustodyClaim.from(command.claim), new SealedOrganizationKey(command.sealedOrganizationKey));
  }
}
