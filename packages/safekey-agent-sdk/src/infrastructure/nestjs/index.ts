import { Module, type DynamicModule } from '@nestjs/common';
import { InMemoryCommandBus as CommandBus } from '../../shared/infrastructure/in-memory-command-bus.js';
import { InMemoryQueryBus as QueryBus } from '../../shared/infrastructure/in-memory-query-bus.js';
import { SafeKeyAgentRuntime } from '../../runtime/safekey-agent-runtime.js';
import type { SafeKeyAgentOptions } from '../../runtime/safekey-agent-options.js';

export { CommandBus, QueryBus, SafeKeyAgentRuntime };
export { LinkAgentCommand, LinkAgentCommandHandler, ReadAgentStatusQuery, ReadAgentStatusQueryHandler } from '../../runtime/agent-messages.js';
export type { SafeKeyAgentOptions, SafeKeyAgentPolicy, SafeKeyAgentPolicyInput, SafeKeyAgentHealth } from '../../runtime/safekey-agent-options.js';

export const SAFEKEY_AGENT_CUSTODY_STORE = Symbol('SafeKeyAgentCustodyStore');
export const SAFEKEY_AGENT_POLICY = Symbol('SafeKeyAgentPolicy');

@Module({})
export class SafeKeyAgentModule {
  static register(options: SafeKeyAgentOptions): DynamicModule {
    return {
      module: SafeKeyAgentModule,
      providers: [
        { provide: SafeKeyAgentRuntime, useFactory: () => SafeKeyAgentRuntime.create(options) },
        { provide: CommandBus, useFactory: (runtime: SafeKeyAgentRuntime) => runtime.commandBus, inject: [SafeKeyAgentRuntime] },
        { provide: QueryBus, useFactory: (runtime: SafeKeyAgentRuntime) => runtime.queryBus, inject: [SafeKeyAgentRuntime] },
        { provide: SAFEKEY_AGENT_CUSTODY_STORE, useFactory: (runtime: SafeKeyAgentRuntime) => runtime.custodyStore, inject: [SafeKeyAgentRuntime] },
        { provide: SAFEKEY_AGENT_POLICY, useFactory: (runtime: SafeKeyAgentRuntime) => runtime.policy, inject: [SafeKeyAgentRuntime] },
        {
          provide: SafeKeyAgentLifecycle,
          useFactory: (runtime: SafeKeyAgentRuntime) => new SafeKeyAgentLifecycle(runtime),
          inject: [SafeKeyAgentRuntime],
        },
      ],
      exports: [SafeKeyAgentRuntime, CommandBus, QueryBus, SAFEKEY_AGENT_CUSTODY_STORE, SAFEKEY_AGENT_POLICY],
    };
  }
}

class SafeKeyAgentLifecycle {
  constructor(private readonly runtime: SafeKeyAgentRuntime) {}

  onApplicationBootstrap(): void { this.runtime.start(); }

  beforeApplicationShutdown(): Promise<void> { return this.runtime.stop(); }
}
