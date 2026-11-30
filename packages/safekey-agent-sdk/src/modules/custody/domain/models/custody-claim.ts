import type { CustodyMaterial } from './custody-material.js';
import { Id } from '../../../../shared/domain/models/id.js';
import type { CustodyClaimPrimitives } from './custody-claim-primitives.js';

export class CustodyClaim {
  private constructor(readonly identity: Readonly<CustodyClaimPrimitives>) {}

  static from(identity: CustodyClaimPrimitives): CustodyClaim {
    const { organizationId, memberId, installationId, installationRevision, requestId, materialKind, materialId } = identity;
    if (!Number.isSafeInteger(installationRevision) || installationRevision < 1
      || (materialKind !== 'organization-key' && materialKind !== 'share')) {
      throw new Error('Invalid custody claim identity');
    }

    return new CustodyClaim(Object.freeze({
      organizationId: new Id(organizationId).value,
      memberId: new Id(memberId).value,
      installationId: new Id(installationId).value,
      requestId: new Id(requestId).value,
      materialId: new Id(materialId).value,
      installationRevision,
      materialKind,
    }));
  }

  requireOrganizationKey(): void {
    if (this.identity.materialKind !== 'organization-key') throw new Error('The claim does not authorize an Organisation Key');
  }

  requireCustodianShare(): void {
    if (this.identity.materialKind !== 'share') throw new Error('The claim does not authorize a custodian share');
  }

  verifyOrganizationKey(material: CustodyMaterial): void {
    if (!material.isOrganizationKey) throw new Error('Invalid Organisation Key material');
  }

  requireMaterial(material: CustodyMaterial): void {
    if (material.isEmpty) throw new Error('Custody claim material must not be empty');
  }

  verifyStoredMaterial(stored: CustodyMaterial, expected?: CustodyMaterial): void {
    this.requireMaterial(stored);
    if (!expected) return;
    if (!stored.equals(expected)) throw new Error('Custody claim conflicts with the durable record');
  }
}
