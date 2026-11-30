export declare const queryResult: unique symbol;

export abstract class Query<Result> {
  declare readonly [queryResult]: Result;
}
