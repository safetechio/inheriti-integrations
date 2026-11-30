import type { SafeKeyAgentEnvironment } from '../../../shared/infrastructure/safekey-agent-deployment.js';
import { setTimeout } from 'node:timers/promises';
import { Id } from '../../../shared/domain/models/id.js';
import { InheritiBusinessApiConnection, type InheritiBusinessCredential } from '../../../shared/infrastructure/inheriti-business-api-connection.js';
import { HttpCustodianShareProducer } from '../../custody/infrastructure/http-custodian-share-producer.js';
import { HttpJobAgentReleaseClient } from './http-job-agent-release-client.js';

interface JobMaterialScope {
  tenantId: Id;
  jobId: Id;
  token: InheritiBusinessCredential;
  organisationKeyClaimId: Id;
  organisationKeyRequestId: Id;
  custodianShareClaimId: Id;
  custodianShareRequestId: Id;
  custodianShareId: Id;
  firstCustodyReservationId?: Id;
}

export class HttpJobAgentMaterialSource {
  private readonly connection: InheritiBusinessApiConnection;
  private readonly releases: HttpJobAgentReleaseClient;
  private readonly custody: HttpCustodianShareProducer;

  constructor(environment: SafeKeyAgentEnvironment, private readonly scope: JobMaterialScope, request: typeof fetch = fetch) {
    this.connection = new InheritiBusinessApiConnection(environment, request);
    this.releases = new HttpJobAgentReleaseClient(environment, request);
    this.custody = new HttpCustodianShareProducer(environment, request);
  }

  async acquire({ session, keyReference, signal: callerSignal }: {
    session: Readonly<{ id: string; planId: string; expiresAt: string; materialVersion?: string }>;
    keyReference: Readonly<{ system: string; contextId: string }>;
    signal?: AbortSignal;
  }) {
    const { tenantId, jobId, token, organisationKeyClaimId, organisationKeyRequestId,
      custodianShareClaimId, custodianShareRequestId, custodianShareId, firstCustodyReservationId } = this.scope;
    if (keyReference.system !== 'INHERITI_BUSINESS' || keyReference.contextId !== tenantId.value || !session.materialVersion) {
      throw new Error('Invalid Agent reveal key reference.');
    }
    const remaining = Date.parse(session.expiresAt) - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0) throw new Error('Agent reveal has expired.');
    const deadline = AbortSignal.timeout(Math.min(remaining, 600_000));
    const signal = callerSignal ? AbortSignal.any([deadline, callerSignal]) : deadline;
    signal.throwIfAborted();
    const revealId = new Id(session.id);
    const planId = new Id(session.planId);
    const job = { revealId, planId, tenantId, jobId, token, ...(signal && { signal }) };
    const organisationKey = await this.releases.acquire({
      ...job, custodyClaimId: organisationKeyClaimId, requestId: organisationKeyRequestId,
    });
    try {
      if (firstCustodyReservationId) {
        await this.custody.collectAndDeliver({
          ...job, materialVersion: session.materialVersion, custodyRequestId: firstCustodyReservationId,
          deliveryRequestId: custodianShareClaimId,
        });
      }
      const shard = await this.releases.acquireCustodianShare({
        ...job, custodyClaimId: custodianShareClaimId, requestId: custodianShareRequestId, custodianShareId,
      });
      const shardBytes = shard.toBytes();
      try {
        const material = await this.readPlanMaterial(revealId, planId, keyReference.contextId, signal);
        const data = new TextDecoder('utf8', { fatal: true }).decode(shardBytes);
        if (!data) throw new Error('Invalid custodied shard.');
        signal?.throwIfAborted();
        material.shares.push({ id: custodianShareId.value, storageLayerId: 'SAFEKEY_AGENT', shareType: 'CUSTODIAN_KEY_SHARD', data });
        return { material, organisationKey };
      } finally {
        shard.clear();
        shardBytes.fill(0);
      }
    } catch (error) {
      organisationKey.fill(0);
      throw error;
    }
  }

  private async readPlanMaterial(revealId: Id, planId: Id, keyContext: string, signal?: AbortSignal) {
    const response = await this.requestPlanMaterial(revealId, signal);
    if (!response.ok) throw new Error(`Agent reveal material failed (HTTP ${response.status}).`);
    const body = this.object(await response.json());
    const { planId: returnedPlan, mergeThreshold, planKey, shares, sourceReference, masterKeyWrapped,
      tenantId, verifiedStorageLayerTypes } = this.object(body.result);
    const source = this.object(sourceReference);
    if (body.ok !== true || returnedPlan !== planId.value || tenantId !== this.scope.tenantId.value ||
      masterKeyWrapped !== true || typeof mergeThreshold !== 'number' || !Number.isSafeInteger(mergeThreshold) ||
      mergeThreshold < 1 || typeof planKey !== 'string' || !planKey || !Array.isArray(shares) || !shares.length ||
      !Array.isArray(verifiedStorageLayerTypes) || !verifiedStorageLayerTypes.every(item => typeof item === 'string') ||
      source.system !== 'INHERITI_BUSINESS' || source.contextId !== keyContext || typeof source.planId !== 'string') {
      throw new Error('Invalid Agent reveal material.');
    }

    return {
      planId: returnedPlan, tenantId, planKey, mergeThreshold, masterKeyWrapped, verifiedStorageLayerTypes,
      sourceReference: { system: source.system, contextId: source.contextId, planId: source.planId },
      shares: shares.map(raw => {
        const { id, storageLayerId, shareType, data } = this.object(raw);
        if (typeof id !== 'string' || id === this.scope.custodianShareId.value || typeof storageLayerId !== 'string' ||
          (shareType !== 'VALIDATOR_SHARD' && shareType !== 'DATA_SHARD' && shareType !== 'BACKUP_SHARD') ||
          typeof data !== 'string' || !data) throw new Error('Invalid Agent reveal shard.');
        return { id, storageLayerId, shareType: String(shareType), data };
      }),
    };
  }

  private async requestPlanMaterial(revealId: Id, signal?: AbortSignal): Promise<Response> {
    const path = `/automation/reveals/${revealId.value}/agent-material`;
    const body = {
      organisationKeyRequestId: this.scope.organisationKeyRequestId.value,
      custodianShareRequestId: this.scope.custodianShareRequestId.value,
    };
    for (;;) {
      signal?.throwIfAborted();
      const response = await this.connection.post(path, body, { token: this.scope.token, signal: signal ?? null })
        .catch((error: unknown) => {
          signal?.throwIfAborted();
          if (!(error instanceof TypeError)) throw error;
          return undefined;
        });
      if (response && ![502, 503, 504].includes(response.status)) return response;
      await response?.body?.cancel();
      await setTimeout(250, undefined, { signal });
    }
  }

  private object(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Agent reveal material.');
    return value as Record<string, unknown>;
  }
}
