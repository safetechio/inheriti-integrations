import type { Command, Query } from '@safetech/safekey-agent-sdk';
import { CommandBus, QueryBus } from '@safetech/safekey-agent-sdk/nestjs';

export abstract class ApiController {
  constructor(private readonly commandBus: CommandBus, private readonly queryBus: QueryBus) {}

  protected dispatch<Result>(command: Command<Result>): Promise<Result> {
    return this.commandBus.execute(command);
  }

  protected ask<Result>(query: Query<Result>): Promise<Result> {
    return this.queryBus.ask(query);
  }
}
