import type { Command, commandResult } from '../domain/models/command.js';
import type { Handler, MessageType } from '../domain/models/message-handler.js';
import { CommandBus } from '../domain/services/command-bus.js';
import { MessageHandlers } from './message-handlers.js';

export class InMemoryCommandBus extends CommandBus {
  readonly #handlers = new MessageHandlers();

  register<Message extends Command<unknown>>(
    type: MessageType<Message>,
    handler: Handler<NoInfer<Message>, NoInfer<Message>[typeof commandResult]>,
  ): void {
    this.#handlers.register(type, handler);
  }

  execute<Message extends Command<unknown>>(command: Message): Promise<Message[typeof commandResult]> {
    return this.#handlers.dispatch(command);
  }
}
