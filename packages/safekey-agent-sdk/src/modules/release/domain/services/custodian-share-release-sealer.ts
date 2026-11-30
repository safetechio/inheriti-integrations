import type { Id } from '../../../../shared/domain/models/id.js';
import type { CustodyMaterial } from '../../../custody/domain/models/custody-material.js';
import type { SealedCustodianShare } from '../../../custody/domain/models/sealed-custodian-share.js';
import type { AgentReleaseRequest } from '../models/agent-release-request.js';

export interface CustodianShareReleaseSealer {
  sealForRelease(request: AgentReleaseRequest, shareId: Id, share: CustodyMaterial, publicKey: string): SealedCustodianShare;
}
