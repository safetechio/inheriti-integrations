import { AgentHttpError } from '../../../shared/infrastructure/agent-http-error.js';
import type { SafeKeyAgentEnvironment } from '../../../shared/infrastructure/safekey-agent-deployment.js';
import { Buffer } from 'node:buffer';
import { Id } from '../../../shared/domain/models/id.js';
import { InheritiBusinessApiConnection } from '../../../shared/infrastructure/inheriti-business-api-connection.js';
import type { AgentInstallation } from '../../installation/domain/models/agent-installation.js';
import type { InstallationIdentity } from '../../installation/domain/services/installation-identity.js';
import { CustodyClaim } from '../domain/models/custody-claim.js';
import { OrganizationKeyClaim } from '../domain/models/organization-key-claim.js';
import { SealedOrganizationKey } from '../domain/models/sealed-organization-key.js';
import type { OrganizationKeyCustodyClient } from '../domain/services/organization-key-custody-client.js';

export class HttpOrganizationKeyCustodyClient implements OrganizationKeyCustodyClient {
  private readonly connection: InheritiBusinessApiConnection;

  constructor(
    environment: SafeKeyAgentEnvironment,
    private readonly installation: AgentInstallation,
    private readonly identity: Pick<InstallationIdentity, 'signChallenge'>,
    request: typeof fetch = fetch,
  ) {
    this.connection = new InheritiBusinessApiConnection(environment, request);
  }

  async list(): Promise<ReadonlyArray<OrganizationKeyClaim>> {
    const claims: OrganizationKeyClaim[] = [];
    let after: string | undefined;
    for (;;) {
      const { items, nextCursor } = this.object(await this.send('list', { after }));
      if (!Array.isArray(items)) throw new Error('Invalid custody claim list.');
      let lastId = after?.toLowerCase();
      for (const item of items) {
        const claim = this.claimFrom(item);
        const id = claim.claim.identity.requestId.toLowerCase();
        if (lastId !== undefined && id <= lastId) throw new Error('Custody claims did not advance.');
        lastId = id;
        claims.push(claim);
      }
      if (nextCursor === undefined) return claims;
      if (items.length === 0 || typeof nextCursor !== 'string') throw new Error('Invalid custody claim cursor.');
      const cursor = new Id(nextCursor).value;
      if (cursor.toLowerCase() !== lastId) throw new Error('Custody claim cursor does not match the last claim.');
      after = cursor;
    }
  }

  async decide(claim: CustodyClaim, approved: boolean): Promise<void> {
    await this.send('decide', { claim, approved });
  }

  async receive(claim: CustodyClaim, signal?: AbortSignal): Promise<SealedOrganizationKey | undefined> {
    const result = await this.send('receive', { claim, signal });
    if (result === undefined) return undefined;
    const { sealedMaterial } = this.object(result);
    if (typeof sealedMaterial !== 'string' || !/^[A-Za-z0-9_-]{342,683}$/.test(sealedMaterial)) {
      throw new Error('Invalid sealed Organisation Key.');
    }
    const decoded = Buffer.from(sealedMaterial, 'base64url');
    if (decoded.toString('base64url') !== sealedMaterial) throw new Error('Invalid sealed Organisation Key.');
    return new SealedOrganizationKey(decoded);
  }

  async confirm(claim: CustodyClaim): Promise<void> {
    await this.send('acknowledge', { claim });
  }

  private async send(
    action: 'list' | 'decide' | 'receive' | 'acknowledge',
    { claim, approved, signal, after }: {
      claim?: CustodyClaim;
      approved?: boolean;
      signal?: AbortSignal | undefined;
      after?: string | undefined;
    } = {},
  ): Promise<unknown> {
    if (claim) this.requireOwnClaim(claim);
    const { tenantId, memberId, installationId, revision } = this.installation;
    const observedAt = new Date().toISOString();
    const claimId = claim?.identity.requestId;
    const proof = Buffer.from(JSON.stringify([
      'inheriti.safekey-agent.custody.v1', action, tenantId.value, memberId.value,
      installationId.value, revision, observedAt, claimId ?? null, approved ?? null,
      ...(after === undefined ? [] : [after]),
    ]));
    const signature = Buffer.from(await this.identity.signChallenge(proof)).toString('base64url');
    const response = await this.connection.post(`/integrations/v1/safekey-agent-custody/${action}`, {
      tenantId: tenantId.value, memberId: memberId.value, installationId: installationId.value,
      revision, observedAt, signature, claimId, approved, after,
    }, { signal: signal ?? null });
    if (!response.ok) throw await AgentHttpError.from(response, 'Organisation Key custody request');
    const envelope = this.object(await response.json());
    if (envelope.ok !== true) throw new Error('Invalid custody response.');
    return envelope.result;
  }

  private claimFrom(value: unknown): OrganizationKeyClaim {
    const { id, tenantId, memberId, installationId, revision, status, expiresAt } = this.object(value);
    if (typeof id !== 'string' || typeof tenantId !== 'string' || typeof memberId !== 'string'
      || typeof installationId !== 'string' || typeof revision !== 'number' || typeof status !== 'string'
      || typeof expiresAt !== 'string') throw new Error('Invalid Organisation Key claim.');
    const claim = CustodyClaim.from({
      organizationId: tenantId, memberId, installationId, installationRevision: revision,
      requestId: id, materialKind: 'organization-key', materialId: tenantId,
    });
    this.requireOwnClaim(claim);
    return new OrganizationKeyClaim(claim, status === 'ACKNOWLEDGED' ? 'CONFIRMED' : status, new Date(expiresAt));
  }

  private requireOwnClaim(claim: CustodyClaim): void {
    claim.requireOrganizationKey();
    const { tenantId, memberId, installationId, revision } = this.installation;
    const target = claim.identity;
    if (target.organizationId !== tenantId.value || target.materialId !== tenantId.value
      || target.memberId !== memberId.value || target.installationId !== installationId.value
      || target.installationRevision !== revision) {
      throw new Error('Custody claim belongs to another installation.');
    }
  }

  private object(value: unknown): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Invalid custody response.');
    return value as Record<string, unknown>;
  }
}
