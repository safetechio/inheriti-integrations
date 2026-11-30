import type { Id } from '../../../../shared/domain/models/id.js';
import type { SealedCustodianShare } from '../../../custody/domain/models/sealed-custodian-share.js';
import type { SealedOrganizationKey } from '../../../custody/domain/models/sealed-organization-key.js';
import type { AgentReleaseRequest } from '../models/agent-release-request.js';

export interface AgentReleaseClient {
  list(after?: Id, signal?: AbortSignal): Promise<{ items: AgentReleaseRequest[]; nextCursor?: Id }>;
  receiveCustodianShare(request: AgentReleaseRequest, signal?: AbortSignal): Promise<SealedCustodianShare | undefined>;
  confirmCustodianShare(request: AgentReleaseRequest, signal?: AbortSignal): Promise<void>;
  organizationKeyDestination(request: AgentReleaseRequest, signal?: AbortSignal): Promise<string>;
  deliverOrganizationKey(request: AgentReleaseRequest, material: SealedOrganizationKey, signal?: AbortSignal): Promise<boolean>;
  custodianShareReleaseDestination(request: AgentReleaseRequest, signal?: AbortSignal): Promise<{ destinationPublicKey: string; custodianShareId: Id }>;
  deliverCustodianShareRelease(request: AgentReleaseRequest, material: SealedCustodianShare, signal?: AbortSignal): Promise<boolean>;
  decide(request: AgentReleaseRequest, approved: boolean, signal?: AbortSignal): Promise<void>;
}
