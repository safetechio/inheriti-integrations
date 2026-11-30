import { CustodyClaim } from '../../../custody/domain/models/custody-claim.js';
import { Id } from '../../../../shared/domain/models/id.js';
import type { AgentInstallation } from '../../../installation/domain/models/agent-installation.js';

export interface AgentReleaseRequestPrimitives {
  id: string;
  tenantId: string;
  memberId: string;
  installationId: string;
  installationRevision: number;
  grantId: string;
  grantRevision: number;
  connectionId: string;
  connectionRevision: number;
  jobId: string;
  planId: string;
  revealId: string;
  materialVersion: string;
  stage: 'ORGANISATION_KEY' | 'CUSTODIAN_SHARE' | 'AGENT_AUTHENTICATION' | 'CUSTODIAN_SHARE_CLAIM';
  status: 'REQUESTED' | 'APPROVED' | 'COMMITTED';
  materialId?: string;
  destinationFingerprint: string;
  nonce: string;
  expiresAt: string;
}

export class AgentReleaseRequest {
  private constructor(private readonly scope: Readonly<AgentReleaseRequestPrimitives>) {}

  static from(input: Record<string, unknown> | AgentReleaseRequestPrimitives): AgentReleaseRequest {
    const { id, tenantId, memberId, installationId, grantId, connectionId, jobId, planId, revealId } = input;
    const { installationRevision, grantRevision, connectionRevision, stage, status, materialVersion, destinationFingerprint, nonce, expiresAt, materialId } = input;
    const isCustodianShareClaim = stage === 'CUSTODIAN_SHARE_CLAIM';
    const hasMaterial = isCustodianShareClaim || ((stage === 'ORGANISATION_KEY' || stage === 'CUSTODIAN_SHARE') && materialId !== undefined);
    if (!this.validRevision(installationRevision) || !this.validRevision(grantRevision) || !this.validRevision(connectionRevision)
      || (stage !== 'ORGANISATION_KEY' && stage !== 'CUSTODIAN_SHARE' && stage !== 'AGENT_AUTHENTICATION' && !isCustodianShareClaim)
      || (status !== 'REQUESTED' && status !== 'APPROVED' && !(hasMaterial && status === 'COMMITTED'))
      || (hasMaterial ? typeof materialId !== 'string' : materialId !== undefined)
      || typeof materialVersion !== 'string' || !/^(?:0|[1-9][0-9]{0,15})$/.test(materialVersion)
      || !Number.isSafeInteger(Number(materialVersion))
      || typeof destinationFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(destinationFingerprint)
      || typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(nonce)
      || typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt))
      || new Date(expiresAt).toISOString() !== expiresAt) {
      throw new Error('Invalid release request.');
    }
    return new AgentReleaseRequest({
      id: this.validId(id),
      tenantId: this.validId(tenantId),
      memberId: this.validId(memberId),
      installationId: this.validId(installationId),
      grantId: this.validId(grantId),
      connectionId: this.validId(connectionId),
      jobId: this.validId(jobId),
      planId: this.validId(planId),
      revealId: this.validId(revealId),
      installationRevision, grantRevision, connectionRevision, materialVersion, stage, status, destinationFingerprint, nonce, expiresAt,
      ...(hasMaterial && { materialId: this.validId(materialId) }),
    });
  }

  private static validId(value: unknown): string {
    if (typeof value !== 'string') throw new Error('Invalid release request identifier.');
    return new Id(value).value;
  }

  private static validRevision(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
  }

  get id(): string { return this.scope.id; }

  requireAssignedTo(installation: AgentInstallation): void {
    if (this.scope.tenantId !== installation.tenantId.value || this.scope.memberId !== installation.memberId.value
      || this.scope.installationId !== installation.installationId.value || this.scope.installationRevision !== installation.revision) {
      throw new Error('Release request belongs to another installation.');
    }
  }

  get isAuthentication(): boolean { return this.scope.stage === 'AGENT_AUTHENTICATION'; }

  requireAuthenticationDestination(signingFingerprint?: string): void {
    if (this.scope.destinationFingerprint !== signingFingerprint) {
      throw new Error('Agent authentication challenge targets another signing key.');
    }
  }

  get isCustodianShareClaim(): boolean { return this.scope.stage === 'CUSTODIAN_SHARE_CLAIM'; }

  requireCustodianShareDestination(wrappingFingerprint?: string): void {
    if (!this.isCustodianShareClaim || this.scope.destinationFingerprint !== wrappingFingerprint) {
      throw new Error('Custodian share claim targets another wrapping key.');
    }
  }

  toCustodianShareClaim(): CustodyClaim {
    const { id, tenantId, memberId, installationId, installationRevision, materialId } = this.scope;
    if (!this.isCustodianShareClaim || !materialId) throw new Error('Expected a custodian share claim.');
    return CustodyClaim.from({
      requestId: id, organizationId: tenantId, memberId, installationId, installationRevision,
      materialKind: 'share', materialId,
    });
  }

  get isReadyToReceiveCustodianShare(): boolean {
    return this.isCustodianShareClaim && (this.scope.status === 'APPROVED' || this.scope.status === 'COMMITTED');
  }

  toOrganizationKeyCustodyClaim(now: Date): CustodyClaim {
    this.requireCurrent(now);
    const { stage, status, materialId, tenantId, memberId, installationId, installationRevision } = this.scope;
    if (stage !== 'ORGANISATION_KEY' || (status !== 'APPROVED' && status !== 'COMMITTED') || !materialId) {
      throw new Error('Organisation Key release requires an approved request with a custody claim.');
    }
    return CustodyClaim.from({
      organizationId: tenantId, memberId, installationId, installationRevision,
      materialKind: 'organization-key', materialId: tenantId, requestId: materialId,
    });
  }

  toReleasedCustodianShareClaim(shareId: Id, now: Date): CustodyClaim {
    this.requireCurrent(now);
    const { stage, status, materialId, tenantId, memberId, installationId, installationRevision } = this.scope;
    if (stage !== 'CUSTODIAN_SHARE' || (status !== 'APPROVED' && status !== 'COMMITTED') || !materialId) {
      throw new Error('Custodian share release requires an approved request with a custody claim.');
    }
    return CustodyClaim.from({
      organizationId: tenantId, memberId, installationId, installationRevision,
      materialKind: 'share', materialId: shareId.value, requestId: materialId,
    });
  }

  requireCommittedOrganizationKey(now: Date): void {
    this.requireCurrent(now);
    if (this.scope.stage !== 'ORGANISATION_KEY' || this.scope.status !== 'COMMITTED' || !this.scope.materialId) {
      throw new Error('Organisation Key release must be committed before opening.');
    }
  }

  requireCurrent(now: Date): void {
    if (Date.parse(this.scope.expiresAt) <= now.getTime()) throw new Error('Release request has expired.');
  }

  toPrimitives(): AgentReleaseRequestPrimitives { return { ...this.scope }; }
}
