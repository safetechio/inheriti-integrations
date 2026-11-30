import { Command } from '../../../../shared/domain/models/command.js';
import type { ReleaseRequestData } from '../list-assigned-release-requests/list-assigned-release-requests-query-response.js';

export class RecordReleaseDecisionCommand extends Command {
  constructor(readonly request: ReleaseRequestData, readonly approved: boolean) { super(); }
}
