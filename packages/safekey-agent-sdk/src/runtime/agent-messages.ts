import type { StartAgentLinkingResponse } from '../modules/linking/application/start-agent-linking/start-agent-linking-response.js';
import { Command } from '../shared/domain/models/command.js';
import { Query } from '../shared/domain/models/query.js';
import type { SafeKeyAgentHealth } from './safekey-agent-options.js';
import type { SafeKeyAgentRuntime } from './safekey-agent-runtime.js';

export class LinkAgentCommand extends Command<StartAgentLinkingResponse> {
  constructor(readonly data: { id: string; label: string; token: string }) { super(); }
}

export class LinkAgentCommandHandler {
  constructor(private readonly runtime: SafeKeyAgentRuntime) {}

  handle(command: LinkAgentCommand): Promise<StartAgentLinkingResponse> {
    return this.runtime.startLinking(command.data);
  }
}

export class ReadAgentStatusQuery extends Query<SafeKeyAgentHealth> {}

export class ReadAgentStatusQueryHandler {
  constructor(private readonly runtime: SafeKeyAgentRuntime) {}

  async handle(): Promise<SafeKeyAgentHealth> {
    return this.runtime.health();
  }
}
