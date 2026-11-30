export declare const commandResult: unique symbol;

export abstract class Command<Result = void> {
  declare readonly [commandResult]: Result;
}
