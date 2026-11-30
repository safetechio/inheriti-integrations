import { CustodyClaim } from '../../domain/models/custody-claim.js';
import type { ConfirmCustodyClaimCommand } from './confirm-custody-claim-command.js';
import type { ConfirmCustodyClaim } from './confirm-custody-claim-use-case.js';

export class ConfirmCustodyClaimCommandHandler {
  constructor(private readonly useCase: ConfirmCustodyClaim) {}

  async handle(command: ConfirmCustodyClaimCommand): Promise<void> {
    await this.useCase.execute(CustodyClaim.from(command.identity));
  }
}
