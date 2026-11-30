import type { Handler, MessageType } from '../domain/models/message-handler.js';

export class MessageHandlers {
  readonly #handlers = new Map<object, Handler<never, unknown>>();

  register<Message extends object, Result>(
    type: MessageType<Message>, handler: Handler<NoInfer<Message>, Result>,
  ): void {
    if (this.#handlers.has(type)) throw new Error(`A handler is already registered for ${type.name}`);
    this.#handlers.set(type, handler);
  }

  async dispatch<Message extends object, Result>(message: Message): Promise<Result> {
    const handler = this.#handlers.get(message.constructor) as Handler<Message, Result> | undefined;
    if (!handler) throw new Error(`No handler registered for ${message.constructor.name}`);
    return handler.handle(message);
  }
}
