import type { SafeKeyAgentEnvironment } from '../../../shared/infrastructure/safekey-agent-deployment.js';
import { createHash, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import type { Id } from '../../../shared/domain/models/id.js';
import { InheritiBusinessApiConnection, type InheritiBusinessCredential } from '../../../shared/infrastructure/inheriti-business-api-connection.js';
import { CustodyMaterial } from '../../custody/domain/models/custody-material.js';
import { SealedCustodianShare } from '../../custody/domain/models/sealed-custodian-share.js';
import { NodeCustodianShareEnvelope } from '../../custody/infrastructure/node-custodian-share-envelope.js';
import { SealedOrganizationKey } from '../../custody/domain/models/sealed-organization-key.js';
import { AgentReleaseRequest } from '../domain/models/agent-release-request.js';
import { NodeOrganizationKeyReleaseEnvelope } from './node-organization-key-release-envelope.js';

interface JobReleaseInput {
  revealId: Id;
  requestId: Id;
  custodyClaimId: Id;
  planId: Id;
  tenantId: Id;
  jobId: Id;
  token: InheritiBusinessCredential;
  signal?: AbortSignal;
}

export class HttpJobAgentReleaseClient {
  private readonly connection: InheritiBusinessApiConnection;
  private readonly wrapping = new NodeOrganizationKeyReleaseEnvelope();
  private readonly shareWrapping = new NodeCustodianShareEnvelope();

  constructor(environment: SafeKeyAgentEnvironment, request: typeof fetch = fetch) {
    this.connection = new InheritiBusinessApiConnection(environment, request);
  }

  async acquire(input: JobReleaseInput): Promise<Uint8Array> {
    const key = await this.acquireMaterial(input);
    try {
      return key.toBytes();
    } finally {
      key.clear();
    }
  }

  acquireCustodianShare(input: JobReleaseInput & { custodianShareId: Id }): Promise<CustodyMaterial> {
    return this.acquireMaterial(input, input.custodianShareId);
  }

  private async acquireMaterial(input: JobReleaseInput, shareId?: Id): Promise<CustodyMaterial> {
    const { revealId, requestId, custodyClaimId, planId, tenantId, jobId, token } = input;
    if (typeof token === 'string' && !token.trim()) throw new Error('A Job token is required for custody release.');
    input.signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(120_000);
    const signal = input.signal ? AbortSignal.any([timeout, input.signal]) : timeout;
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const destinationPublicKey = publicKey.export({ format: 'pem', type: 'spki' }).toString();
    const fingerprint = createHash('sha256').update(publicKey.export({ format: 'der', type: 'spki' })).digest('hex');
    const path = shareId ? 'custodian-share/release-requests' : 'organisation-key/requests';
    const requests = `/automation/reveals/${revealId.value}/${path}`;
    const options = { token, signal };
    const reserve = async () => {
      const result = this.object(await this.post(requests, {
        requestId: requestId.value, custodyClaimId: custodyClaimId.value, destinationPublicKey,
      }, options, true));
      this.requireShare(result, shareId);
      return AgentReleaseRequest.from(this.object(result.request));
    };
    const request = await reserve();
    const scope = request.toPrimitives();
    if (scope.stage !== (shareId ? 'CUSTODIAN_SHARE' : 'ORGANISATION_KEY') || scope.id !== requestId.value || scope.revealId !== revealId.value
      || scope.planId !== planId.value || scope.tenantId !== tenantId.value || scope.jobId !== jobId.value
      || scope.materialId !== custodyClaimId.value || scope.destinationFingerprint !== fingerprint) {
      throw new Error('Invalid release request.');
    }

    const resource = `${requests}/${requestId.value}`;
    let restoreReservation = false;
    for (;;) {
      signal.throwIfAborted();
      request.requireCurrent(new Date());
      let received: unknown;
      try {
        if (restoreReservation) {
          const current = (await reserve()).toPrimitives();
          if (JSON.stringify({ ...current, status: scope.status }) !== JSON.stringify(scope)) {
            throw new Error('Release scope changed.');
          }
          restoreReservation = false;
        }
        received = await this.post(`${resource}/receive`, {}, options);
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof TypeError)) throw error;
        restoreReservation = true;
      }
      if (received === undefined) {
        await setTimeout(250, undefined, { signal });
        continue;
      }

      const delivery = this.object(received);
      this.requireShare(delivery, shareId);
      const committed = AgentReleaseRequest.from(this.object(delivery.request));
      if (JSON.stringify(committed.toPrimitives()) !== JSON.stringify({ ...scope, status: 'COMMITTED' })) {
        throw new Error('Release scope changed.');
      }
      signal.throwIfAborted();
      const key = this.open(committed, delivery.envelope, privateKey, shareId);
      try {
        await this.post(`${resource}/confirm`, {}, options, true);
        signal.throwIfAborted();
        committed.requireCurrent(new Date());
        return key;
      } catch (error) {
        key.clear();
        throw error;
      }
    }
  }

  private requireShare(data: Record<string, unknown>, shareId?: Id): void {
    if (shareId && data.custodianShareId !== shareId.value) throw new Error('Custodian share release scope changed.');
  }

  private open(request: AgentReleaseRequest, envelope: unknown, privateKey: KeyObject, shareId?: Id): CustodyMaterial {
    const limit = shareId ? 117_600 : 342;
    if (typeof envelope !== 'string' || !envelope.length || envelope.length > limit) throw new Error('Invalid release envelope.');
    const bytes = Buffer.from(envelope, 'base64url');
    if (bytes.toString('base64url') !== envelope) throw new Error('Invalid release envelope.');
    if (shareId) {
      const packet = SealedCustodianShare.fromPrimitives(JSON.parse(bytes.toString('utf8')));
      return this.shareWrapping.openRelease(request, shareId, packet, privateKey);
    }
    if (bytes.length !== 256) throw new Error('Invalid Organisation Key release envelope.');
    const key = this.wrapping.open(request, new SealedOrganizationKey(bytes), privateKey);
    try {
      return new CustodyMaterial(key);
    } finally {
      key.fill(0);
    }
  }

  private async post(path: string, body: object, options: { token: InheritiBusinessCredential; signal: AbortSignal }, idempotent = false): Promise<unknown> {
    const response = await this.connection.post(path, body, options).catch((error: unknown) => {
      options.signal.throwIfAborted();
      if (!idempotent || !(error instanceof TypeError)) throw error;
      return this.connection.post(path, body, options);
    });
    if (!response.ok) throw new Error(`Custody release failed (HTTP ${response.status}).`);
    const payload = this.object(await response.json());
    if (payload.ok !== true) throw new Error('Invalid custody release response.');
    return payload.result;
  }

  private object(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid custody release response.');
    return value as Record<string, unknown>;
  }
}
