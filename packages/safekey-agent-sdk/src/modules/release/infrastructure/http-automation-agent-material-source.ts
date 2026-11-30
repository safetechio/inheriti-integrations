import type { SafeKeyAgentEnvironment } from '../../../shared/infrastructure/safekey-agent-deployment.js';
import { Id } from '../../../shared/domain/models/id.js';
import { InheritiBusinessApiConnection } from '../../../shared/infrastructure/inheriti-business-api-connection.js';
import { HttpJobAgentMaterialSource } from './http-job-agent-material-source.js';

export class HttpAutomationAgentMaterialSource {
  private readonly connection: InheritiBusinessApiConnection;
  private readonly jobId: Id;

  constructor(
    private readonly environment: SafeKeyAgentEnvironment,
    jobId: string,
    private readonly getBearerToken: () => Promise<string>,
    private readonly request: typeof fetch = fetch,
  ) {
    this.connection = new InheritiBusinessApiConnection(environment, request);
    this.jobId = new Id(jobId);
  }

  async acquire(input: Parameters<HttpJobAgentMaterialSource['acquire']>[0]) {
    const { session, keyReference, signal } = input;
    if (keyReference.system !== 'INHERITI_BUSINESS') throw new Error('Invalid Agent reveal key reference.');
    const tenantId = new Id(keyReference.contextId);
    const revealId = new Id(session.id);
    const response = await this.connection.get(`/automation/reveals/${revealId.value}/agent-material-scope`, {
      token: this.getBearerToken, ...(signal && { signal }),
    });
    if (!response.ok) throw new Error(`Agent reveal custody scope failed (HTTP ${response.status}).`);
    const responseBody = this.record(await response.json());
    if (responseBody.ok !== true) throw new Error('Invalid Agent reveal custody scope.');
    const scope = this.record(responseBody.result);
    if (scope.tenantId !== tenantId.value || scope.jobId !== this.jobId.value) {
      throw new Error('Agent reveal custody belongs to another Job.');
    }
    const existingClaim = scope.custodianShareClaimId;
    const source = new HttpJobAgentMaterialSource(this.environment, {
      tenantId, jobId: this.jobId, token: this.getBearerToken,
      organisationKeyClaimId: this.id(scope.organisationKeyClaimId),
      organisationKeyRequestId: new Id(Id.generate()),
      custodianShareId: this.id(scope.custodianShareId),
      custodianShareClaimId: existingClaim === undefined ? new Id(Id.generate()) : this.id(existingClaim),
      custodianShareRequestId: new Id(Id.generate()),
      ...(existingClaim === undefined && { firstCustodyReservationId: new Id(Id.generate()) }),
    }, this.request);
    return source.acquire(input);
  }

  private record(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Agent reveal custody scope.');
    return value as Record<string, unknown>;
  }

  private id(value: unknown): Id {
    if (typeof value !== 'string') throw new Error('Invalid Agent reveal custody scope.');
    return new Id(value);
  }
}
