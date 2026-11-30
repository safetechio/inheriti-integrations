import type { Query, queryResult } from '../models/query.js';
import type { Handler, MessageType } from '../models/message-handler.js';

export abstract class QueryBus {
  abstract register<Message extends Query<unknown>>(
    type: MessageType<Message>,
    handler: Handler<NoInfer<Message>, NoInfer<Message>[typeof queryResult]>,
  ): void;

  abstract ask<Message extends Query<unknown>>(query: Message): Promise<Message[typeof queryResult]>;
}
