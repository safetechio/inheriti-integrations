import type { CustodyStore } from '../../../custody/domain/repositories/custody-store.js';
import type { CustodyEncryption } from '../../../custody/domain/services/custody-encryption.js';
import type { AgentInstallation } from '../../../installation/domain/models/agent-installation.js';
import type { AgentReleaseRequest } from '../../domain/models/agent-release-request.js';
import type { AgentReleaseClient } from '../../domain/services/agent-release-client.js';
import type { CustodianShareReleaseSealer } from '../../domain/services/custodian-share-release-sealer.js';

export class DeliverCustodianShareReleaseUseCase {
  constructor(
    private readonly installation: AgentInstallation,
    private readonly client: Pick<AgentReleaseClient, 'custodianShareReleaseDestination' | 'deliverCustodianShareRelease'>,
    private readonly custody: Pick<CustodyStore, 'read'>,
    private readonly encryption: Pick<CustodyEncryption, 'open'>,
    private readonly sealer: CustodianShareReleaseSealer,
  ) {}

  async execute(request: AgentReleaseRequest, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    request.requireAssignedTo(this.installation);
    const { destinationPublicKey, custodianShareId } = await this.client.custodianShareReleaseDestination(request, signal);
    const claim = request.toReleasedCustodianShareClaim(custodianShareId, new Date());
    const record = await this.custody.read(claim);
    if (!record?.isConfirmed) throw new Error('The custodian share claim is unconfirmed.');
    signal?.throwIfAborted();
    request.requireCurrent(new Date());
    const share = await this.encryption.open(claim, record);
    let sealed;
    try {
      signal?.throwIfAborted();
      request.requireCurrent(new Date());
      sealed = this.sealer.sealForRelease(request, custodianShareId, share, destinationPublicKey);
    } finally {
      share.clear();
    }
    await this.client.deliverCustodianShareRelease(request, sealed, signal);
  }
}
