import type { Command, commandResult } from '../models/command.js';
import type { Handler, MessageType } from '../models/message-handler.js';

export abstract class CommandBus {
  abstract register<Message extends Command<unknown>>(
    type: MessageType<Message>,
    handler: Handler<NoInfer<Message>, NoInfer<Message>[typeof commandResult]>,
  ): void;

  abstract execute<Message extends Command<unknown>>(command: Message): Promise<Message[typeof commandResult]>;
}
