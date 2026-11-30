import { AcceptCustodianShareClaimUseCase } from '../../../custody/application/accept-custodian-share-claim/accept-custodian-share-claim-use-case.js';
import { ConfirmCustodyClaim } from '../../../custody/application/confirm-custody-claim/confirm-custody-claim-use-case.js';
import type { CustodyStore } from '../../../custody/domain/repositories/custody-store.js';
import type { CustodianShareClaimRecipient } from '../../../custody/domain/services/custodian-share-claim-recipient.js';
import type { CustodyAcceptance } from '../../../custody/domain/services/custody-acceptance.js';
import type { AgentReleaseRequest } from '../../domain/models/agent-release-request.js';
import type { AgentReleaseClient } from '../../domain/services/agent-release-client.js';

export class ReceiveCustodianShareUseCase {
  constructor(
    private readonly client: Pick<AgentReleaseClient, 'receiveCustodianShare' | 'confirmCustodianShare'>,
    private readonly recipient: CustodianShareClaimRecipient,
    private readonly custody: CustodyAcceptance,
    private readonly store: CustodyStore,
  ) {}

  async execute(request: AgentReleaseRequest, signal?: AbortSignal): Promise<void> {
    const claim = request.toCustodianShareClaim();
    const confirmation = new ConfirmCustodyClaim(this.store, this.custody, {
      confirm: () => this.client.confirmCustodianShare(request, signal),
    });
    if (await this.store.read(claim)) {
      await confirmation.execute(claim);
      return;
    }

    if (!request.isReadyToReceiveCustodianShare) return;
    const envelope = await this.client.receiveCustodianShare(request, signal);
    if (!envelope) return;

    const acceptance = new AcceptCustodianShareClaimUseCase(this.recipient, this.custody, confirmation);
    await acceptance.execute(claim, envelope);
  }
}
