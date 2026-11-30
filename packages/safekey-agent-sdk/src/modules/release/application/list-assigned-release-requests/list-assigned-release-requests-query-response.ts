export interface ReleaseRequestData {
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

export interface ListAssignedReleaseRequestsQueryResponse {
  items: ReleaseRequestData[];
  nextCursor?: string;
}
