import type { CustodyStore } from '../../../custody/domain/repositories/custody-store.js';
import type { CustodyEncryption } from '../../../custody/domain/services/custody-encryption.js';
import type { AgentInstallation } from '../../../installation/domain/models/agent-installation.js';
import type { AgentReleaseRequest } from '../../domain/models/agent-release-request.js';
import type { OrganizationKeyReleaseSealer } from '../../domain/services/organization-key-release-sealer.js';

export class SealOrganizationKeyReleaseUseCase {
  constructor(
    private readonly installation: AgentInstallation,
    private readonly custody: Pick<CustodyStore, 'read'>,
    private readonly encryption: Pick<CustodyEncryption, 'open'>,
    private readonly sealer: OrganizationKeyReleaseSealer,
  ) {}

  async execute(request: AgentReleaseRequest, destinationPublicKey: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    request.requireAssignedTo(this.installation);
    const claim = request.toOrganizationKeyCustodyClaim(new Date());
    const record = await this.custody.read(claim);
    if (!record?.isConfirmed) throw new Error('The Organisation Key custody claim is unconfirmed.');
    signal?.throwIfAborted();
    request.requireCurrent(new Date());

    const material = await this.encryption.open(claim, record);
    try {
      signal?.throwIfAborted();
      request.requireCurrent(new Date());
      claim.verifyOrganizationKey(material);
      return this.sealer.seal(request, material, destinationPublicKey);
    } finally {
      material.clear();
    }
  }
}
