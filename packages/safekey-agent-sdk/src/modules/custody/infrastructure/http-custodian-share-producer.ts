import type { SafeKeyAgentEnvironment } from '../../../shared/infrastructure/safekey-agent-deployment.js';
import { setTimeout } from 'node:timers/promises';
import { Id } from '../../../shared/domain/models/id.js';
import { InheritiBusinessApiConnection, type InheritiBusinessCredential } from '../../../shared/infrastructure/inheriti-business-api-connection.js';
import { CustodyClaim } from '../domain/models/custody-claim.js';
import { CustodyMaterial } from '../domain/models/custody-material.js';
import { NodeCustodianShareEnvelope } from './node-custodian-share-envelope.js';

export class HttpCustodianShareProducer {
  private static readonly retryIntervalMs = 250;
  private static readonly maxDeliveryMs = 120_000;
  private static readonly pendingErrors = new Set([
    'safekey_agent_custody_approval_pending',
    'safekey_agent_custody_recipient_not_waiting',
    'safekey_agent_custody_handoff_unconfirmed',
  ]);
  private readonly connection: InheritiBusinessApiConnection;
  private readonly envelope = new NodeCustodianShareEnvelope();

  constructor(environment: SafeKeyAgentEnvironment, request: typeof fetch = fetch) {
    this.connection = new InheritiBusinessApiConnection(environment, request);
  }

  async collectAndDeliver({
    revealId, planId, custodyRequestId, deliveryRequestId = custodyRequestId, materialVersion, token, signal,
  }: {
    revealId: Id;
    planId: Id;
    custodyRequestId: Id;
    deliveryRequestId?: Id;
    materialVersion: string;
    token: InheritiBusinessCredential;
    signal?: AbortSignal;
  }): Promise<void> {
    if (typeof token === 'string' && !token.trim()) throw new Error('A Job token is required to deliver a custodian share.');

    signal?.throwIfAborted();
    const response = await this.collect(revealId, custodyRequestId, materialVersion, token, signal);
    if (!response.ok) throw new Error(`Custodian share collection failed (HTTP ${response.status}).`);

    const collected = this.collectedShare(await response.json(), planId);
    signal?.throwIfAborted();
    if (!collected) return;
    const shareId = new Id(collected.id);
    const bytes = new TextEncoder().encode(collected.data);
    const share = new CustodyMaterial(bytes);
    bytes.fill(0);
    try {
      await this.deliver({
        revealId, requestId: deliveryRequestId, shareId, share, token, ...(signal && { signal }),
      });
    } finally {
      share.clear();
    }
  }

  async deliver({
    revealId, requestId, shareId, share, token, signal,
  }: {
    revealId: Id;
    requestId: Id;
    shareId: Id;
    share: CustodyMaterial;
    token: InheritiBusinessCredential;
    signal?: AbortSignal;
  }): Promise<void> {
    if (typeof token === 'string' && !token.trim()) throw new Error('A Job token is required to deliver a custodian share.');

    const requestsPath = `/automation/reveals/${revealId.value}/custodian-share/requests`;
    const deadline = Date.now() + HttpCustodianShareProducer.maxDeliveryMs;
    const authorization = await this.post(
      requestsPath, { requestId: requestId.value }, token, deadline, signal,
    );
    const target = this.object(authorization.result);
    const { organizationId, memberId, installationId, installationRevision, wrappingPublicKey } = target;
    if (target.requestId !== requestId.value || target.materialId !== shareId.value || target.materialKind !== 'share'
      || typeof organizationId !== 'string' || typeof memberId !== 'string' || typeof installationId !== 'string'
      || typeof installationRevision !== 'number' || typeof wrappingPublicKey !== 'string') {
      throw new Error('Invalid custodian share delivery authorization.');
    }

    const expiresAt = target.expiresAt === undefined
      ? deadline : typeof target.expiresAt === 'string' ? Date.parse(target.expiresAt) : NaN;
    if (!Number.isFinite(expiresAt)) throw new Error('Invalid custodian share delivery expiration.');
    const deliveryDeadline = Math.min(deadline, expiresAt);
    this.timeRemaining(deliveryDeadline, signal);

    const claim = CustodyClaim.from({
      organizationId, memberId, installationId, installationRevision,
      materialKind: 'share', requestId: requestId.value, materialId: shareId.value,
    });
    const envelope = this.envelope.seal(claim, share, wrappingPublicKey);
    await this.post(`${requestsPath}/${requestId.value}/deliver`, envelope.toPrimitives(), token, deliveryDeadline, signal, true);
  }

  private collectedShare(payload: unknown, planId: Id): { id: string; data: string } | undefined {
    const { ok, result } = this.object(payload);
    const material = this.object(result);
    const { planId: collectedPlanId, masterKeyWrapped, shares } = material;
    if (ok !== true || Object.keys(material).length !== 3 || collectedPlanId !== planId.value || masterKeyWrapped !== true) {
      throw new Error('Invalid collected custodian share material.');
    }
    if (material.confirmed === true) return undefined;
    if (!Array.isArray(shares) || shares.length !== 1) {
      throw new Error('Invalid collected custodian share material.');
    }

    const { id, data, shareType, storageLayerId } = this.object(shares[0]);
    if (shareType !== 'CUSTODIAN_KEY_SHARD' || typeof id !== 'string'
      || typeof storageLayerId !== 'string' || !storageLayerId
      || typeof data !== 'string' || !data.trim()) {
      throw new Error('Invalid collected custodian share material.');
    }
    return { id, data };
  }

  private async collect(revealId: Id, custodyRequestId: Id, materialVersion: string, token: InheritiBusinessCredential, callerSignal?: AbortSignal) {
    const path = `/automation/reveals/${revealId.value}/material`;
    const body = { materialVersion, custodyRequestId: custodyRequestId.value };
    const timeout = AbortSignal.timeout(HttpCustodianShareProducer.maxDeliveryMs);
    const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout;
    const options = { token, signal };
    try {
      return await this.connection.post(path, body, options);
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof TypeError)) throw error;
      return this.connection.post(path, body, options);
    }
  }

  private async post(
    path: string, body: object, token: InheritiBusinessCredential, deadline: number, callerSignal?: AbortSignal, requireConfirmation = false,
  ): Promise<Record<string, unknown>> {
    const timeout = AbortSignal.timeout(this.timeRemaining(deadline, callerSignal));
    const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout;

    for (;;) {
      this.timeRemaining(deadline, signal);
      const response = await this.connection.post(path, body, { token, signal });
      if (response.ok) {
        const result = this.object(await response.json().catch(() => signal.throwIfAborted()));
        if (result.ok !== true) throw new Error('Invalid custodian share delivery response.');
        if (!requireConfirmation) return result;
        const { confirmed } = this.object(result.result);
        if (confirmed === true) return result;
        if (confirmed !== false) throw new Error('Invalid custodian share delivery confirmation.');
      } else if (response.status !== 400 || !await this.isPending(response)) {
        throw new Error(`Custodian share delivery request failed (HTTP ${response.status}).`);
      }
      const delay = Math.min(HttpCustodianShareProducer.retryIntervalMs, this.timeRemaining(deadline, signal));
      await setTimeout(delay, undefined, { signal });
    }
  }

  private async isPending(response: Response): Promise<boolean> {
    const body: unknown = await response.json().catch(() => undefined);
    if (typeof body !== 'object' || body === null || !('ok' in body) || body.ok !== false
      || !('error' in body) || typeof body.error !== 'string') return false;
    return HttpCustodianShareProducer.pendingErrors.has(body.error);
  }

  private timeRemaining(deadline: number, signal?: AbortSignal): number {
    signal?.throwIfAborted();
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('Custodian share delivery expired.');
    return remaining;
  }

  private object(value: unknown): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error('Invalid custodian share delivery response.');
    }
    return value as Record<string, unknown>;
  }
}
