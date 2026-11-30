import { AgentReleaseRequest } from '../../domain/models/agent-release-request.js';
import type { RecordReleaseDecisionCommand } from './record-release-decision-command.js';
import type { RecordReleaseDecisionUseCase } from './record-release-decision-use-case.js';

export class RecordReleaseDecisionCommandHandler {
  constructor(private readonly useCase: RecordReleaseDecisionUseCase) {}

  handle(command: RecordReleaseDecisionCommand): Promise<void> {
    return this.useCase.execute(AgentReleaseRequest.from(command.request), command.approved);
  }
}
