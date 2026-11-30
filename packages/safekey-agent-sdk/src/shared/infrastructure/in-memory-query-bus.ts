import type { Query, queryResult } from '../domain/models/query.js';
import type { Handler, MessageType } from '../domain/models/message-handler.js';
import { QueryBus } from '../domain/services/query-bus.js';
import { MessageHandlers } from './message-handlers.js';

export class InMemoryQueryBus extends QueryBus {
  readonly #handlers = new MessageHandlers();

  register<Message extends Query<unknown>>(
    type: MessageType<Message>,
    handler: Handler<NoInfer<Message>, NoInfer<Message>[typeof queryResult]>,
  ): void {
    this.#handlers.register(type, handler);
  }

  ask<Message extends Query<unknown>>(query: Message): Promise<Message[typeof queryResult]> {
    return this.#handlers.dispatch(query);
  }
}
