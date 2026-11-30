import { CustodyClaim } from '../domain/models/custody-claim.js';

export class CustodyClaimBinding {
  static fromRecordId(id: string): CustodyClaim {
    const [format, organizationId, memberId, installationId, requestId, materialId, installationRevision, materialKind] =
      JSON.parse(id) as [string, string, string, string, string, string, number, 'organization-key' | 'share'];
    if (format !== 'inheriti.custody.v1') throw new Error('Invalid custody record binding.');
    const claim = CustodyClaim.from({ organizationId, memberId, installationId, requestId, materialId, installationRevision, materialKind });
    if (this.forClaim(claim) !== id) throw new Error('Invalid custody record binding.');
    return claim;
  }

  static forClaim(claim: CustodyClaim): string {
    const { organizationId, memberId, installationId, requestId, materialId, installationRevision, materialKind } = claim.identity;
    return JSON.stringify([
      'inheriti.custody.v1', organizationId, memberId, installationId, requestId, materialId, installationRevision, materialKind,
    ]);
  }
}
