import { CustodyClaim } from '../../domain/models/custody-claim.js';
import { CustodyMaterial } from '../../domain/models/custody-material.js';
import type { StoreCustodyClaimCommand } from './store-custody-claim-command.js';
import type { StoreCustodyClaim } from './store-custody-claim-use-case.js';

export class StoreCustodyClaimCommandHandler {
  constructor(private readonly useCase: StoreCustodyClaim) {}

  async handle(command: StoreCustodyClaimCommand): Promise<void> {
    const claim = CustodyClaim.from(command.identity);
    const material = command.material ? new CustodyMaterial(command.material) : undefined;
    try {
      await this.useCase.execute(claim, material);
    } finally {
      material?.clear();
    }
  }
}
