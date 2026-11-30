import { Id } from '../../../../shared/domain/models/id.js';
import type { ListAssignedReleaseRequestsQuery } from './list-assigned-release-requests-query.js';
import type { ListAssignedReleaseRequestsUseCase } from './list-assigned-release-requests-use-case.js';

export class ListAssignedReleaseRequestsQueryHandler {
  constructor(private readonly useCase: ListAssignedReleaseRequestsUseCase) {}

  handle(query: ListAssignedReleaseRequestsQuery) {
    return this.useCase.execute(query.after === undefined ? undefined : new Id(query.after));
  }
}
