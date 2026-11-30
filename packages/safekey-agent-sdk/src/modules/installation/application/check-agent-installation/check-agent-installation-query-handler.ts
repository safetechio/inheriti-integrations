import { Id } from '../../../../shared/domain/models/id.js';
import { AgentInstallation } from '../../domain/models/agent-installation.js';
import type { CheckAgentInstallationQuery } from './check-agent-installation-query.js';
import type { CheckAgentInstallationUseCase } from './check-agent-installation-use-case.js';

export class CheckAgentInstallationQueryHandler {
  constructor(private readonly useCase: CheckAgentInstallationUseCase) {}

  async handle(query: CheckAgentInstallationQuery) {
    const { tenantId, memberId, installationId, revision } = query.installation;
    return this.useCase.execute(new AgentInstallation(new Id(tenantId), new Id(memberId), new Id(installationId), revision));
  }
}
