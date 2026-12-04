import { AgentHttpError } from '../../../shared/infrastructure/agent-http-error.js';
import type { SafeKeyAgentEnvironment } from '../../../shared/infrastructure/safekey-agent-deployment.js';
import { Id } from '../../../shared/domain/models/id.js';
import { InheritiBusinessApiConnection } from '../../../shared/infrastructure/inheriti-business-api-connection.js';
import { ActiveInstallation, type AgentInstallation, type InstallationStatusProof } from '../domain/models/agent-installation.js';
import type { InstallationStatusClient } from '../domain/services/installation-status-client.js';

export class HttpInstallationStatusClient implements InstallationStatusClient {
  readonly #connection: InheritiBusinessApiConnection;

  constructor(environment: SafeKeyAgentEnvironment, request: typeof fetch = fetch) {
    this.#connection = new InheritiBusinessApiConnection(environment, request);
  }

  async check(installation: AgentInstallation, proof: InstallationStatusProof): Promise<ActiveInstallation> {
    const { installationId, tenantId, memberId, revision } = installation;
    const path = `/integrations/v1/safekey-agent-installations/${installationId}/status`;
    const response = await this.#connection.post(path, {
      tenantId: tenantId.value, memberId: memberId.value, revision,
      observedAt: proof.observedAt.toISOString(), signature: proof.signature,
    });
    if (!response.ok) throw await AgentHttpError.from(response, 'Installation status check');

    const reply = await response.json().catch(() => undefined) as {
      ok?: boolean;
      result?: { installationId: string; revision: number; status: string };
    } | undefined;
    if (reply?.ok !== true || reply.result?.status !== 'ACTIVE') throw new Error('Invalid installation status response.');
    return new ActiveInstallation(new Id(reply.result.installationId), reply.result.revision);
  }
}
