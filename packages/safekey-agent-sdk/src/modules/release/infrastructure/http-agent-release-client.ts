import { AgentHttpError } from '../../../shared/infrastructure/agent-http-error.js';
import type { SafeKeyAgentEnvironment } from '../../../shared/infrastructure/safekey-agent-deployment.js';
import { Buffer } from 'node:buffer';
import { setTimeout } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { Id } from '../../../shared/domain/models/id.js';
import { InheritiBusinessApiConnection } from '../../../shared/infrastructure/inheriti-business-api-connection.js';
import type { AgentInstallation } from '../../installation/domain/models/agent-installation.js';
import type { InstallationIdentity } from '../../installation/domain/services/installation-identity.js';
import type { SealedOrganizationKey } from '../../custody/domain/models/sealed-organization-key.js';
import { SealedCustodianShare } from '../../custody/domain/models/sealed-custodian-share.js';
import { AgentReleaseRequest } from '../domain/models/agent-release-request.js';
import type { AgentReleaseClient } from '../domain/services/agent-release-client.js';

export class HttpAgentReleaseClient implements AgentReleaseClient {
  private readonly endpoint: string;
  private readonly connection: InheritiBusinessApiConnection;

  constructor(
    environment: SafeKeyAgentEnvironment,
    private readonly installation: AgentInstallation,
    private readonly identity: Pick<InstallationIdentity, 'signChallenge'> & Partial<Pick<InstallationIdentity, 'fingerprints'>>,
    request: typeof fetch = fetch,
    private readonly canDeliver?: (request: AgentReleaseRequest, signal?: AbortSignal) => Promise<boolean>,
  ) {
    this.connection = new InheritiBusinessApiConnection(environment, request);
    this.endpoint = `/integrations/v1/safekey-agent-installations/${installation.installationId.value}/release-requests`;
  }

  async list(after?: Id, signal?: AbortSignal): ReturnType<AgentReleaseClient['list']> {
    const { result } = await this.send({ kind: 'list', after: after?.value }, signal);
    const { items, nextCursor } = this.object(result);
    if (!Array.isArray(items) || items.length > 100) throw new Error('Invalid release request list.');
    let previousId = after?.value.toLowerCase();
    const requests = items.map(value => {
      const item = AgentReleaseRequest.from(this.object(value));
      this.requireAssignedRequest(item);
      const id = item.id.toLowerCase();
      if (previousId !== undefined && id <= previousId) throw new Error('Release requests did not advance.');
      previousId = id;
      return item;
    });
    if (nextCursor === undefined) return { items: requests };
    if (typeof nextCursor !== 'string' || requests.length === 0 || requests.at(-1)?.id !== nextCursor) {
      throw new Error('Invalid release request cursor.');
    }
    return { items: requests, nextCursor: new Id(nextCursor) };
  }

  async decide(request: AgentReleaseRequest, approved: boolean, signal?: AbortSignal): Promise<void> {
    this.requireAssignedRequest(request);
    request.requireCurrent(new Date());
    if (typeof approved !== 'boolean') throw new Error('Invalid release decision.');
    await this.send({ kind: 'decide', id: request.id, proof: this.proofFor(request), approved }, signal);
  }

  async receiveCustodianShare(request: AgentReleaseRequest, signal?: AbortSignal): Promise<SealedCustodianShare | undefined> {
    if (!request.isReadyToReceiveCustodianShare) throw new Error('Custodian share claim is not approved for delivery.');
    this.requireAssignedRequest(request);
    if (request.toPrimitives().status === 'APPROVED') request.requireCurrent(new Date());
    const { result } = await this.send({ kind: 'receive', id: request.id, proof: this.proofFor(request) }, signal);
    return result === undefined ? undefined : SealedCustodianShare.fromPrimitives(this.object(result).envelope);
  }

  async confirmCustodianShare(request: AgentReleaseRequest, signal?: AbortSignal): Promise<void> {
    if (!request.isCustodianShareClaim) throw new Error('Expected a custodian share claim.');
    this.requireAssignedRequest(request);
    await this.send({ kind: 'confirm', id: request.id, proof: this.proofFor(request) }, signal);
  }

  async organizationKeyDestination(request: AgentReleaseRequest, signal?: AbortSignal): Promise<string> {
    this.requireAssignedRequest(request);
    request.toOrganizationKeyCustodyClaim(new Date());
    const { result } = await this.send({
      kind: 'organisation-key-destination', id: request.id, proof: this.proofFor(request),
    }, signal);
    const { destinationPublicKey } = this.object(result);
    if (typeof destinationPublicKey !== 'string' || !destinationPublicKey || destinationPublicKey.length > 1024) {
      throw new Error('Invalid Organisation Key release destination.');
    }
    return destinationPublicKey;
  }

  async custodianShareReleaseDestination(request: AgentReleaseRequest, signal?: AbortSignal) {
    this.requireAssignedRequest(request);
    request.requireCurrent(new Date());
    if (request.toPrimitives().stage !== 'CUSTODIAN_SHARE') throw new Error('Expected a custodian share release.');
    const { result } = await this.send({
      kind: 'custodian-share-destination', id: request.id, proof: this.proofFor(request),
    }, signal);
    const { destinationPublicKey, custodianShareId } = this.object(result);
    if (typeof destinationPublicKey !== 'string' || !destinationPublicKey || destinationPublicKey.length > 1024
      || typeof custodianShareId !== 'string') throw new Error('Invalid custodian share release destination.');
    const shareId = new Id(custodianShareId);
    request.toReleasedCustodianShareClaim(shareId, new Date());
    return { destinationPublicKey, custodianShareId: shareId };
  }

  async deliverOrganizationKey(request: AgentReleaseRequest, material: SealedOrganizationKey, signal?: AbortSignal): Promise<boolean> {
    request.toOrganizationKeyCustodyClaim(new Date());
    const bytes = material.toBytes();
    if (bytes.length < 256 || bytes.length > 512) throw new Error('Invalid Organisation Key release envelope.');
    return this.deliver(request, 'organisation-key-delivery', Buffer.from(bytes).toString('base64url'), signal);
  }

  async deliverCustodianShareRelease(request: AgentReleaseRequest, material: SealedCustodianShare, signal?: AbortSignal): Promise<boolean> {
    if (request.toPrimitives().stage !== 'CUSTODIAN_SHARE') throw new Error('Expected a custodian share release.');
    const envelope = Buffer.from(JSON.stringify(material.toPrimitives())).toString('base64url');
    return this.deliver(request, 'custodian-share-delivery', envelope, signal);
  }

  private async deliver(request: AgentReleaseRequest, kind: 'organisation-key-delivery' | 'custodian-share-delivery',
    envelope: string, signal?: AbortSignal): Promise<boolean> {
    this.requireAssignedRequest(request);
    const envelopeDigest = createHash('sha256').update(envelope).digest('hex');
    const delivery = { kind, id: request.id, proof: this.proofFor(request), envelope, envelopeDigest };
    for (;;) {
      request.requireCurrent(new Date());
      signal?.throwIfAborted();
      if (this.canDeliver && !await this.canDeliver(request, signal)) return false;
      const response = await this.send(delivery, signal);
      if (response.waitingForRecipient !== true) {
        const { confirmed } = this.object(response.result);
        if (confirmed === true) return true;
        if (confirmed !== false) throw new Error('Invalid release confirmation.');
      }
      await setTimeout(250, undefined, { signal });
    }
  }

  private proofFor(request: AgentReleaseRequest) {
    const { nonce, materialVersion, destinationFingerprint } = request.toPrimitives();
    return { nonce, materialVersion, destinationFingerprint, scopeDigest: this.scopeDigest(request) };
  }

  private requireAssignedRequest(request: AgentReleaseRequest): void {
    request.requireAssignedTo(this.installation);
    if (request.isAuthentication) {
      request.requireAuthenticationDestination(this.identity.fingerprints?.signing);
    }
    if (request.isCustodianShareClaim) request.requireCustodianShareDestination(this.identity.fingerprints?.wrapping);
  }

  private async send(
    action: { kind: 'list'; after: string | undefined } | {
      kind: 'decide' | 'receive' | 'confirm' | 'organisation-key-destination' | 'custodian-share-destination'; id: string;
      proof: { nonce: string; materialVersion: string; destinationFingerprint: string; scopeDigest: string };
      approved?: boolean;
    } | {
      kind: 'organisation-key-delivery' | 'custodian-share-delivery'; id: string; proof: ReturnType<HttpAgentReleaseClient['proofFor']>;
      envelope: string; envelopeDigest: string;
    },
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const { tenantId, memberId, installationId, revision } = this.installation;
    const observedAt = new Date().toISOString();
    const id = action.kind === 'list' ? undefined : action.id;
    const proof = action.kind === 'list' ? undefined : action.proof;
    const approved = action.kind === 'decide' ? action.approved : undefined;
    const after = action.kind === 'list' ? action.after : undefined;
    const delivery = 'envelope' in action ? action : undefined;
    const transcript = Buffer.from(JSON.stringify([
      'inheriti.safekey-agent.release.v1', action.kind, tenantId.value, memberId.value,
      installationId.value, revision, observedAt, id ?? null, approved ?? null,
      after ?? null, proof?.nonce ?? null, proof?.materialVersion ?? null, proof?.destinationFingerprint ?? null,
      proof?.scopeDigest ?? null, ...(delivery ? [delivery.envelopeDigest] : []),
    ]));
    const signature = Buffer.from(await this.identity.signChallenge(transcript)).toString('base64url');
    const endpoint = id === undefined ? this.endpoint : `${this.endpoint}/${id}/${action.kind === 'decide' ? 'decision' : action.kind}`;
    const response = await this.connection.post(endpoint, {
      tenantId: tenantId.value, memberId: memberId.value, revision, observedAt, signature, after, ...proof, approved,
      ...(delivery && { envelope: delivery.envelope, envelopeDigest: delivery.envelopeDigest }),
    }, { signal: signal ?? null });
    if (!response.ok) {
      let failure: unknown;
      if (delivery && response.status === 400) {
        failure = await response.json().catch(() => undefined);
        if (failure && typeof failure === 'object' && 'error' in failure &&
          this.canRetryDelivery(delivery.kind, failure.error)) return { waitingForRecipient: true };
      }
      throw await AgentHttpError.from(response, 'Release request', failure);
    }
    const envelope = this.object(await response.json());
    if (envelope.ok !== true) throw new Error('Invalid release response.');
    return { result: envelope.result };
  }

  private canRetryDelivery(kind: 'organisation-key-delivery' | 'custodian-share-delivery', error: unknown): boolean {
    const purpose = kind === 'organisation-key-delivery' ? 'organisation_key' : 'custodian_share';
    return error === `safekey_agent_${purpose}_recipient_not_waiting` || error === `safekey_agent_${purpose}_handoff_unconfirmed`
      || error === 'safekey_agent_organisation_key_recipient_not_waiting'
      || error === 'safekey_agent_organisation_key_handoff_unconfirmed';
  }

  private scopeDigest(request: AgentReleaseRequest): string {
    const {
      id, tenantId, memberId, installationId, installationRevision, grantId, grantRevision, connectionId,
      connectionRevision, jobId, planId, revealId, materialVersion, stage, destinationFingerprint, nonce, expiresAt, materialId,
    } = request.toPrimitives();
    const scope = JSON.stringify([
      'inheriti.safekey-agent.release-context.v1', id, tenantId, memberId, installationId, installationRevision,
      grantId, grantRevision, connectionId, connectionRevision, jobId, planId, revealId, materialVersion,
      stage, destinationFingerprint, nonce, expiresAt,
      ...(materialId === undefined ? [] : [materialId]),
    ]);
    return createHash('sha256').update(scope, 'utf8').digest('hex');
  }

  private object(value: unknown): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Invalid release response.');
    return value as Record<string, unknown>;
  }
}
