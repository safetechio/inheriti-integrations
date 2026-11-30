import { Query } from '../../../../shared/domain/models/query.js';
import type { ListAssignedReleaseRequestsQueryResponse } from './list-assigned-release-requests-query-response.js';

export class ListAssignedReleaseRequestsQuery extends Query<ListAssignedReleaseRequestsQueryResponse> {
  constructor(readonly after?: string) { super(); }
}
