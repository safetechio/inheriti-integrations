import type { CustodyMaterial } from '../../../custody/domain/models/custody-material.js';
import type { SealedOrganizationKey } from '../../../custody/domain/models/sealed-organization-key.js';
import type { AgentReleaseRequest } from '../models/agent-release-request.js';

export interface OrganizationKeyReleaseSealer {
  seal(request: AgentReleaseRequest, material: CustodyMaterial, destinationPublicKey: string): SealedOrganizationKey;
}
