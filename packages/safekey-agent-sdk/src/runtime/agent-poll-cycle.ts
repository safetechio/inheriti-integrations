import type { CustodyStore, PendingCustodyConfirmation } from '../modules/custody/domain/repositories/custody-store.js';
import { AcceptOrganizationKeyClaimUseCase } from '../modules/custody/application/accept-organization-key-claim/accept-organization-key-claim-use-case.js';
import { ConfirmCustodyClaim } from '../modules/custody/application/confirm-custody-claim/confirm-custody-claim-use-case.js';
import { ReceiveOrganizationKeyUseCase } from '../modules/custody/application/receive-organization-key/receive-organization-key-use-case.js';
import { StoreCustodyClaim } from '../modules/custody/application/store-custody-claim/store-custody-claim-use-case.js';
import type { OrganizationKeyClaim } from '../modules/custody/domain/models/organization-key-claim.js';
import { HttpOrganizationKeyCustodyClient } from '../modules/custody/infrastructure/http-organization-key-custody-client.js';
import { NodeCustodianShareEnvelope } from '../modules/custody/infrastructure/node-custodian-share-envelope.js';
import type { NodeCustodyEncryption } from '../modules/custody/infrastructure/node-custody-encryption.js';
import type { AgentInstallation } from '../modules/installation/domain/models/agent-installation.js';
import { DeliverCustodianShareReleaseUseCase } from '../modules/release/application/deliver-custodian-share-release/deliver-custodian-share-release-use-case.js';
import { DeliverOrganizationKeyReleaseUseCase } from '../modules/release/application/deliver-organization-key-release/deliver-organization-key-release-use-case.js';
import { ReceiveCustodianShareUseCase } from '../modules/release/application/receive-custodian-share/receive-custodian-share-use-case.js';
import { RecordReleaseDecisionUseCase } from '../modules/release/application/record-release-decision/record-release-decision-use-case.js';
import { SealOrganizationKeyReleaseUseCase } from '../modules/release/application/seal-organization-key-release/seal-organization-key-release-use-case.js';
import { AgentReleaseRequest } from '../modules/release/domain/models/agent-release-request.js';
import { HttpAgentReleaseClient } from '../modules/release/infrastructure/http-agent-release-client.js';
import { NodeOrganizationKeyReleaseEnvelope } from '../modules/release/infrastructure/node-organization-key-release-envelope.js';
import type { Id } from '../shared/domain/models/id.js';
import { deferAgentWork, type SafeKeyAgentOptions, type SafeKeyAgentPolicy } from './safekey-agent-options.js';

export class AgentPollCycle {
  private readonly policy: SafeKeyAgentPolicy;
  private readonly organizationKeys: HttpOrganizationKeyCustodyClient;
  private readonly confirmOrganizationKey: ConfirmCustodyClaim;
  private readonly releaseRequests: HttpAgentReleaseClient;
  private readonly recordDecision: RecordReleaseDecisionUseCase;
  private readonly releaseOrganizationKey: DeliverOrganizationKeyReleaseUseCase;
  private readonly releaseShare: DeliverCustodianShareReleaseUseCase;

  constructor(
    private readonly options: SafeKeyAgentOptions,
    private readonly installation: AgentInstallation,
    private readonly store: CustodyStore,
    private readonly encryption: NodeCustodyEncryption,
    request: typeof fetch,
  ) {
    const { environment, identity } = options;
    this.policy = options.policy ?? deferAgentWork;
    this.organizationKeys = new HttpOrganizationKeyCustodyClient(environment, installation, identity, request);
    this.confirmOrganizationKey = new ConfirmCustodyClaim(
      store, new StoreCustodyClaim(store, encryption), this.organizationKeys);
    this.releaseRequests = new HttpAgentReleaseClient(environment, installation, identity, request,
      async (release, signal) => (await this.policy.decide({
        kind: 'release', request: Object.freeze(release.toPrimitives()),
      }, signal ?? new AbortController().signal)) === true);
    this.recordDecision = new RecordReleaseDecisionUseCase(this.releaseRequests);
    this.releaseOrganizationKey = new DeliverOrganizationKeyReleaseUseCase(this.releaseRequests,
      new SealOrganizationKeyReleaseUseCase(installation, store, encryption, new NodeOrganizationKeyReleaseEnvelope()));
    this.releaseShare = new DeliverCustodianShareReleaseUseCase(
      installation, this.releaseRequests, store, encryption, new NodeCustodianShareEnvelope());
  }

  async execute(signal: AbortSignal): Promise<void> {
    let failed = false;
    const attempt = async (work: () => Promise<void>) => {
      signal.throwIfAborted();
      try {
        await work();
      } catch {
        signal.throwIfAborted();
        failed = true;
      }
    };
    await attempt(async () => {
      for (const claim of await this.organizationKeys.list()) {
        await attempt(() => this.processOrganizationKey(claim, signal));
      }
    });
    const { tenantId, memberId, installationId, revision } = this.installation;
    await attempt(async () => {
      const pending = await this.store.pendingConfirmations?.({
        organizationId: tenantId.value, memberId: memberId.value, installationId: installationId.value,
        installationRevision: revision,
      });
      for (const item of pending ?? []) await attempt(() => this.retryConfirmation(item, signal));
    });
    await attempt(async () => {
      let after: Id | undefined;
      do {
        signal.throwIfAborted();
        const page = await this.releaseRequests.list(after, signal);
        for (const item of page.items) await attempt(() => this.processRelease(item, signal));
        after = page.nextCursor;
      } while (after);
    });
    if (failed) throw new Error('SafeKey Agent could not complete a polling cycle.');
  }

  private async processOrganizationKey({ claim, status, expiresAt }: OrganizationKeyClaim, signal: AbortSignal) {
    if (status === 'REJECTED') return;
    const decision = await this.policy.decide({
      kind: 'organization-key-custody', claim: claim.identity, status, expiresAt: expiresAt.toISOString(),
    }, signal);
    signal.throwIfAborted();
    if (status === 'REQUESTED') {
      if (typeof decision === 'boolean' && expiresAt.getTime() > Date.now()) {
        await this.organizationKeys.decide(claim, decision);
      }
    } else if (decision === true) {
      const stored = await this.store.read(claim);
      if (stored && !stored.isConfirmed) {
        await this.confirmOrganizationKey.execute(claim);
      } else if (!stored && (status === 'APPROVED' || status === 'HANDED_OFF') && expiresAt.getTime() > Date.now()) {
        const custody = new StoreCustodyClaim(this.store, this.encryption,
          JSON.stringify({ status, expiresAt: expiresAt.toISOString() }));
        const receive = new ReceiveOrganizationKeyUseCase(this.organizationKeys,
          new AcceptOrganizationKeyClaimUseCase(this.options.identity, custody), this.confirmOrganizationKey);
        await receive.execute(claim, signal);
      }
    }
  }

  private async processRelease(request: AgentReleaseRequest, signal: AbortSignal) {
    const data = request.toPrimitives();
    if (Date.parse(data.expiresAt) <= Date.now() && !(data.stage === 'CUSTODIAN_SHARE_CLAIM'
      && data.status === 'COMMITTED' && await this.store.read(request.toCustodianShareClaim()))) return;
    const decision = await this.policy.decide({ kind: 'release', request: Object.freeze(data) }, signal);
    signal.throwIfAborted();
    if (data.status === 'REQUESTED') {
      if (typeof decision === 'boolean') await this.recordDecision.execute(request, decision, signal);
      return;
    }
    if (decision !== true) return;

    switch (data.stage) {
      case 'AGENT_AUTHENTICATION': return;
      case 'CUSTODIAN_SHARE_CLAIM':
        return new ReceiveCustodianShareUseCase(this.releaseRequests, this.options.identity,
          new StoreCustodyClaim(this.store, this.encryption, JSON.stringify(data)), this.store).execute(request, signal);
      case 'ORGANISATION_KEY': return this.deliver(this.releaseOrganizationKey, request, signal);
      case 'CUSTODIAN_SHARE': return this.deliver(this.releaseShare, request, signal);
    }
  }

  private async deliver(
    useCase: DeliverOrganizationKeyReleaseUseCase | DeliverCustodianShareReleaseUseCase,
    request: AgentReleaseRequest,
    signal: AbortSignal,
  ) {
    // Give other requests a turn while the recipient is waiting to acknowledge.
    const budget = AbortSignal.timeout(5_000);
    try {
      await useCase.execute(request, AbortSignal.any([signal, budget]));
    } catch (error) {
      if (signal.aborted || !budget.aborted) throw error;
    }
  }

  private async retryConfirmation({ claim, context }: PendingCustodyConfirmation, signal: AbortSignal) {
    const { organizationId, memberId, installationId, installationRevision } = claim.identity;
    const installation = this.installation;
    if (organizationId !== installation.tenantId.value || memberId !== installation.memberId.value
      || installationId !== installation.installationId.value || installationRevision !== installation.revision) {
      throw new Error('Custody receipt belongs to another installation.');
    }
    const data = JSON.parse(context) as Record<string, unknown>;
    if (claim.identity.materialKind === 'organization-key') {
      const { status, expiresAt } = data;
      if ((status !== 'APPROVED' && status !== 'HANDED_OFF') || typeof expiresAt !== 'string') {
        throw new Error('Invalid Organisation Key receipt context.');
      }
      const expiry = new Date(expiresAt);
      if (!Number.isFinite(expiry.getTime()) || expiry.toISOString() !== expiresAt) {
        throw new Error('Invalid Organisation Key receipt expiry.');
      }
      // The store already accepted this claim. Reconcile its receipt without authorizing another handoff.
      signal.throwIfAborted();
      await this.confirmOrganizationKey.execute(claim);
      return;
    }

    const request = AgentReleaseRequest.from(data);
    request.requireAssignedTo(installation);
    request.requireCustodianShareDestination(this.options.identity.fingerprints.wrapping);
    const retry = request.toCustodianShareClaim();
    if (!request.isReadyToReceiveCustodianShare || retry.identity.requestId !== claim.identity.requestId
      || retry.identity.materialId !== claim.identity.materialId) throw new Error('Invalid custodian share receipt context.');
    signal.throwIfAborted();
    const confirm = new ConfirmCustodyClaim(this.store, new StoreCustodyClaim(this.store, this.encryption), {
      confirm: () => this.releaseRequests.confirmCustodianShare(request, signal),
    });
    await confirm.execute(claim);
  }
}
