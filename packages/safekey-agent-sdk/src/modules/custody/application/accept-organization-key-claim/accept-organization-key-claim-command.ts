import { Command } from '../../../../shared/domain/models/command.js';
import type { CustodyClaimPrimitives } from '../../domain/models/custody-claim-primitives.js';

export class AcceptOrganizationKeyClaimCommand extends Command {
  constructor(readonly claim: CustodyClaimPrimitives, readonly sealedOrganizationKey: Uint8Array) { super(); }
}
