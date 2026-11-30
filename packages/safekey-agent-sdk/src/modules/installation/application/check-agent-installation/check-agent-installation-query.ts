import { Query } from '../../../../shared/domain/models/query.js';
import type { CheckAgentInstallationQueryResponse } from './check-agent-installation-query-response.js';

export class CheckAgentInstallationQuery extends Query<CheckAgentInstallationQueryResponse> {
  constructor(readonly installation: {
    tenantId: string;
    memberId: string;
    installationId: string;
    revision: number;
  }) { super(); }
}
