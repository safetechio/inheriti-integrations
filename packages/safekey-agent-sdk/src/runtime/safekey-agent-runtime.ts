import { AgentHttpError, readAgentFailureDiagnostic } from '../shared/infrastructure/agent-http-error.js';
import { setTimeout } from 'node:timers/promises';
import type { CustodyStore } from '../modules/custody/domain/repositories/custody-store.js';
import { NodeCustodyEncryption } from '../modules/custody/infrastructure/node-custody-encryption.js';
import { CheckAgentInstallationQueryHandler } from '../modules/installation/application/check-agent-installation/check-agent-installation-query-handler.js';
import { CheckAgentInstallationQuery } from '../modules/installation/application/check-agent-installation/check-agent-installation-query.js';
import { CheckAgentInstallationUseCase } from '../modules/installation/application/check-agent-installation/check-agent-installation-use-case.js';
import { HttpInstallationStatusClient } from '../modules/installation/infrastructure/http-installation-status-client.js';
import { StartAgentLinkingCommandHandler } from '../modules/linking/application/start-agent-linking/start-agent-linking-command-handler.js';
import { StartAgentLinkingCommand } from '../modules/linking/application/start-agent-linking/start-agent-linking-command.js';
import { StartAgentLinkingUseCase } from '../modules/linking/application/start-agent-linking/start-agent-linking-use-case.js';
import { HttpLinkingClient } from '../modules/linking/infrastructure/http-linking-client.js';
import { NodeEnrollmentProofProvider } from '../modules/linking/infrastructure/node-enrollment-proof-provider.js';
import { InMemoryCommandBus } from '../shared/infrastructure/in-memory-command-bus.js';
import { InMemoryQueryBus } from '../shared/infrastructure/in-memory-query-bus.js';
import { AgentPollCycle } from './agent-poll-cycle.js';
import { LinkAgentCommand, LinkAgentCommandHandler, ReadAgentStatusQuery, ReadAgentStatusQueryHandler } from './agent-messages.js';
import { deferAgentWork, type SafeKeyAgentHealth, type SafeKeyAgentOptions, type SafeKeyAgentPolicy } from './safekey-agent-options.js';

export class SafeKeyAgentRuntime {
  readonly #lifetime = new AbortController();
  readonly #linking = new Set<Promise<unknown>>();
  readonly #request: typeof fetch;
  readonly #pollIntervalMs: number;
  readonly #encryption: NodeCustodyEncryption;
  readonly #check: CheckAgentInstallationQueryHandler;
  #loop?: Promise<void>;
  #closing?: Promise<void>;
  #status: SafeKeyAgentHealth['status'] = 'starting';
  #lastFailure: SafeKeyAgentHealth['lastFailure'];

  readonly commandBus = new InMemoryCommandBus();
  readonly queryBus = new InMemoryQueryBus();
  readonly policy: SafeKeyAgentPolicy;

  private constructor(
    private readonly options: SafeKeyAgentOptions,
    readonly custodyStore: CustodyStore,
    private readonly closeStore?: () => void,
  ) {
    this.#pollIntervalMs = options.pollIntervalMs ?? 2_000;
    if (!Number.isSafeInteger(this.#pollIntervalMs) || this.#pollIntervalMs < 1 || this.#pollIntervalMs > 60_000) {
      throw new Error('SafeKey Agent poll interval must be 1–60000 milliseconds.');
    }
    const request = options.fetch ?? fetch;
    this.#request = (input, init) => request(input, {
      ...init,
      signal: AbortSignal.any([this.#lifetime.signal, AbortSignal.timeout(10_000), ...(init?.signal ? [init.signal] : [])]),
    });
    this.#encryption = new NodeCustodyEncryption(options.custodyKeyProvider);
    this.#check = new CheckAgentInstallationQueryHandler(
      new CheckAgentInstallationUseCase(new HttpInstallationStatusClient(options.environment, this.#request), options.identity));
    this.policy = options.policy ?? deferAgentWork;
    this.queryBus.register(CheckAgentInstallationQuery, this.#check);
    this.queryBus.register(ReadAgentStatusQuery, new ReadAgentStatusQueryHandler(this));
    this.commandBus.register(LinkAgentCommand, new LinkAgentCommandHandler(this));
  }

  static async create(options: SafeKeyAgentOptions): Promise<SafeKeyAgentRuntime> {
    if (options.custodyStore) return new SafeKeyAgentRuntime(options, options.custodyStore);
    if (!options.custodyDatabasePath) throw new Error('SafeKey Agent requires a custody database path or adapter.');
    const { SqliteCustodyStore } = await import('../modules/custody/infrastructure/sqlite-custody-store.js');
    const store = new SqliteCustodyStore(options.custodyDatabasePath);
    try {
      return new SafeKeyAgentRuntime(options, store, () => store.close());
    } catch (error) {
      store.close();
      throw error;
    }
  }

  start(): void {
    this.#lifetime.signal.throwIfAborted();
    this.#loop ??= Promise.resolve().then(() => this.poll(this.#lifetime.signal));
  }

  health(): SafeKeyAgentHealth {
    const health: SafeKeyAgentHealth = { status: this.#status, ready: this.#status === 'ready' };
    if (this.#status === 'degraded' && this.#lastFailure) {
      const diagnostic = readAgentFailureDiagnostic(this.#lastFailure);
      if (diagnostic) health.lastFailure = diagnostic;
    }
    return health;
  }

  async startLinking({ id, label, token }: LinkAgentCommand['data']) {
    this.#lifetime.signal.throwIfAborted();
    const handler = new StartAgentLinkingCommandHandler(new StartAgentLinkingUseCase(
      new HttpLinkingClient(this.options.environment, token, this.#request), new NodeEnrollmentProofProvider(this.options.identity)));
    const linking = handler.handle(new StartAgentLinkingCommand({ id, label }));
    this.#linking.add(linking);
    try {
      return await linking;
    } finally {
      this.#linking.delete(linking);
    }
  }

  stop(): Promise<void> {
    return this.#closing ??= this.shutdown();
  }

  private async shutdown(): Promise<void> {
    this.#status = 'stopped';
    this.#lifetime.abort();
    await Promise.allSettled([this.#loop, ...this.#linking]);
    this.closeStore?.();
  }

  private async poll(signal: AbortSignal) {
    let failures = 0;
    while (!signal.aborted) {
      try {
        const installation = await this.options.loadInstallation(signal);
        signal.throwIfAborted();
        if (installation) {
          await this.queryBus.ask(new CheckAgentInstallationQuery({
            tenantId: installation.tenantId.value, memberId: installation.memberId.value,
            installationId: installation.installationId.value, revision: installation.revision,
          }));
          await new AgentPollCycle(this.options, installation, this.custodyStore, this.#encryption, this.#request).execute(signal);
        }
        if (signal.aborted) return;
        this.#status = installation ? 'ready' : 'unlinked';
        this.#lastFailure = undefined;
        failures = 0;
      } catch (error) {
        if (signal.aborted) return;
        this.#status = 'degraded';
        this.#lastFailure = error instanceof AgentHttpError ? error.diagnostic : { operation: 'Agent poll' };
        failures = Math.min(failures + 1, 6);
      }
      try {
        await setTimeout(Math.min(this.#pollIntervalMs * 2 ** failures, 60_000), undefined, { signal });
      } catch {
        return;
      }
    }
  }
}
