import type { ActiveInstallation, AgentInstallation } from '../../domain/models/agent-installation.js';
import type { InstallationStatusClient } from '../../domain/services/installation-status-client.js';
import type { InstallationStatusSigner } from '../../domain/services/installation-status-signer.js';
import type { CheckAgentInstallationQueryResponse } from './check-agent-installation-query-response.js';

export class CheckAgentInstallationUseCase {
  constructor(
    private readonly client: InstallationStatusClient,
    private readonly signer: InstallationStatusSigner,
  ) {}

  async execute(installation: AgentInstallation): Promise<CheckAgentInstallationQueryResponse> {
    const proof = await this.signer.proveInstallationStatus(installation, new Date());
    const status = await this.client.check(installation, proof);
    installation.requireActive(status);
    return this.toResponse(status);
  }

  private toResponse(status: ActiveInstallation): CheckAgentInstallationQueryResponse {
    return { installationId: status.installationId.value, revision: status.revision, status: 'ACTIVE' };
  }
}
