export interface CustodyClaimPrimitives {
  readonly organizationId: string;
  readonly memberId: string;
  readonly installationId: string;
  readonly installationRevision: number;
  readonly requestId: string;
  readonly materialKind: 'organization-key' | 'share';
  readonly materialId: string;
}
