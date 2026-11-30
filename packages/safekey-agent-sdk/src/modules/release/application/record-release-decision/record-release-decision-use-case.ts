import type { AgentReleaseRequest } from '../../domain/models/agent-release-request.js';
import type { AgentReleaseClient } from '../../domain/services/agent-release-client.js';

export class RecordReleaseDecisionUseCase {
  constructor(private readonly client: Pick<AgentReleaseClient, 'decide'>) {}

  execute(request: AgentReleaseRequest, approved: boolean, signal?: AbortSignal): Promise<void> {
    return this.client.decide(request, approved, signal);
  }
}
