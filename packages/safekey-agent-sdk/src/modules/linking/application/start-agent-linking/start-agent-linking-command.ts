import { Command } from '../../../../shared/domain/models/command.js';
import type { StartAgentLinkingResponse } from './start-agent-linking-response.js';

export class StartAgentLinkingCommand extends Command<StartAgentLinkingResponse> {
  constructor(readonly data: { id: string; label: string }) { super(); }
}
