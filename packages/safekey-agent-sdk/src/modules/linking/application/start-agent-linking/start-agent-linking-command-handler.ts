import { Id } from '../../../../shared/domain/models/id.js';
import { AgentEnrollment } from '../../domain/models/agent-enrollment.js';
import type { StartAgentLinkingResponse } from './start-agent-linking-response.js';
import type { StartAgentLinkingCommand } from './start-agent-linking-command.js';
import type { StartAgentLinkingUseCase } from './start-agent-linking-use-case.js';

export class StartAgentLinkingCommandHandler {
  constructor(private readonly useCase: StartAgentLinkingUseCase) {}

  async handle(command: StartAgentLinkingCommand): Promise<StartAgentLinkingResponse> {
    return this.useCase.execute(new AgentEnrollment(new Id(command.data.id), command.data.label));
  }
}
