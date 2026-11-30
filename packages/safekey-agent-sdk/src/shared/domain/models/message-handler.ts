export type MessageType<Message> = abstract new (...args: never[]) => Message;
export type Handler<Message, Result> = { handle: (message: Message) => Promise<Result> };
