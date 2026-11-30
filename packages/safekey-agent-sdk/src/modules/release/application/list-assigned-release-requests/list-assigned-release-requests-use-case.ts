import type { Id } from '../../../../shared/domain/models/id.js';
import type { AgentReleaseRequest } from '../../domain/models/agent-release-request.js';
import type { AgentReleaseClient } from '../../domain/services/agent-release-client.js';
import type { ListAssignedReleaseRequestsQueryResponse } from './list-assigned-release-requests-query-response.js';

export class ListAssignedReleaseRequestsUseCase {
  constructor(private readonly client: Pick<AgentReleaseClient, 'list'>) {}

  async execute(after?: Id, signal?: AbortSignal): Promise<ListAssignedReleaseRequestsQueryResponse> {
    const { items, nextCursor } = await this.client.list(after, signal);
    return this.toResponse(items, nextCursor);
  }

  private toResponse(items: AgentReleaseRequest[], nextCursor?: Id): ListAssignedReleaseRequestsQueryResponse {
    return { items: items.map(item => item.toPrimitives()), ...(nextCursor ? { nextCursor: nextCursor.value } : {}) };
  }
}
