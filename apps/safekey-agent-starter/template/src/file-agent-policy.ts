import { SafeKeyAgentPolicyDocument, type SafeKeyAgentPolicy, type SafeKeyAgentPolicyInput } from '@safetech/safekey-agent-sdk';
import type { AgentFiles } from './agent-files.js';

export class FileAgentPolicy implements SafeKeyAgentPolicy {
  constructor(private readonly files: AgentFiles) {}

  async decide(input: SafeKeyAgentPolicyInput): Promise<boolean | undefined> {
    const policy = await this.files.policy();
    if (policy === undefined) return;
    return SafeKeyAgentPolicyDocument.parse(policy).evaluate(input);
  }
}
