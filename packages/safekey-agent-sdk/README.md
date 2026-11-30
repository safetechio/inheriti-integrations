# SafeKey Agent SDK

For local custody, inject a `CustodyStore` and `NodeCustodyEncryption` into
`StoreCustodyClaim`. The injected key provider supplies the active 32-byte key
and retrieves historical keys by version. Keep those keys outside the custody
database. An authenticated local receipt reports a pending confirmation.

The SQLite adapter is available from `@safetech/safekey-agent-sdk/sqlite`. It
uses the Node.js built-in SQLite module, available without a flag from Node.js
22.13.0. Use a local file on the installation's private persistent volume and
close the adapter on shutdown. The SDK root works with a custom store without
importing SQLite.

## Commands and queries

Register handlers once where the application is assembled. Callers dispatch a DTO
with primitive fields. A handler validates the fields by creating the domain
models before running the use case.

```ts
const commands = new CommandBus();
commands.register(StartAgentLinkingCommand, new StartAgentLinkingCommandHandler(linking));
const review = await commands.execute(new StartAgentLinkingCommand({ id: enrollmentId, label }));

const queries = new QueryBus();
queries.register(CheckAgentInstallationQuery, new CheckAgentInstallationQueryHandler(installationStatus));
const status = await queries.ask(new CheckAgentInstallationQuery({ tenantId, memberId, installationId, revision }));
```

Here `linking` and `installationStatus` are configured SDK use cases. Both
buses are exported from `@safetech/safekey-agent-sdk`.

## Agent runtime

For Node, create the runtime with `await SafeKeyAgentRuntime.create(options)`
and call `start()` once. Call `await stop()` before exiting. The runtime
cancels outbound requests and waits for the poller before closing the SQLite
store it opened. The caller owns an injected store and can close it after
stopping the runtime.

In NestJS, import `SafeKeyAgentModule.register(options)` from
`@safetech/safekey-agent-sdk/nestjs`. The module starts polling at application
bootstrap and stops on Nest shutdown. Enable shutdown hooks in the host to
handle process signals. Inject `CommandBus` and dispatch
`new LinkAgentCommand({ id, label, token })` to start enrollment. The enrollment
credential applies to that command. Use `QueryBus` and `new ReadAgentStatusQuery()`
for runtime health. The module also exports `SafeKeyAgentRuntime`,
`SAFEKEY_AGENT_CUSTODY_STORE` and `SAFEKEY_AGENT_POLICY` as DI tokens.

Provide the `environment`, installation identity, custody key provider and a
`loadInstallation` function. Choose `local`, `dev`, `stg`, or `prod`. The SDK resolves
the Inheriti Business service for the selected environment. The loader can return `undefined` while enrollment
is pending. Once Business approves the installation, the host supplies the
approved tenant, member, installation and revision through the loader. Supply
either a `custodyDatabasePath` on a private persistent volume or a custom
`custodyStore`. The runtime reports readiness after an active installation
check and a successful poll.

The local policy receives validated claim or release metadata. Return `true`
to authorize the operation, `false` to explicitly reject a pending request,
or `undefined` to leave it pending. The default leaves requests pending and
permits no custody or release action. Supply a policy appropriate for the
customer installation before processing real material.

For receipt recovery after a restart, the SQLite adapter saves the pending
confirmation context atomically with the encrypted claim. The runtime retries
only pending receipts for the active installation and authenticates the local
record again before acknowledging. Custom stores can implement the same
semantics with the third argument to `insertIfAbsent` and
`pendingConfirmations`. Clear the saved context after confirmation.
