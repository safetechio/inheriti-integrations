import { AgentReleaseRequest } from '../../domain/models/agent-release-request.js';
import type { ReceiveCustodianShareCommand } from './receive-custodian-share-command.js';
import type { ReceiveCustodianShareUseCase } from './receive-custodian-share-use-case.js';

export class ReceiveCustodianShareCommandHandler {
  constructor(private readonly useCase: ReceiveCustodianShareUseCase) {}

  async handle(command: ReceiveCustodianShareCommand): Promise<void> {
    await this.useCase.execute(AgentReleaseRequest.from(command.request));
  }
}
