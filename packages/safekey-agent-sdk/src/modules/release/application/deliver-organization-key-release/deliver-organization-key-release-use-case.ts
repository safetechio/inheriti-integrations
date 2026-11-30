import type { AgentReleaseRequest } from '../../domain/models/agent-release-request.js';
import type { AgentReleaseClient } from '../../domain/services/agent-release-client.js';
import type { SealOrganizationKeyReleaseUseCase } from '../seal-organization-key-release/seal-organization-key-release-use-case.js';

export class DeliverOrganizationKeyReleaseUseCase {
  constructor(
    private readonly client: Pick<AgentReleaseClient, 'organizationKeyDestination' | 'deliverOrganizationKey'>,
    private readonly sealing: Pick<SealOrganizationKeyReleaseUseCase, 'execute'>,
  ) {}

  async execute(request: AgentReleaseRequest, signal?: AbortSignal): Promise<void> {
    const destination = await this.client.organizationKeyDestination(request, signal);
    const sealed = await this.sealing.execute(request, destination, signal);
    await this.client.deliverOrganizationKey(request, sealed, signal);
  }
}
