declare const brandSymbol: unique symbol;

export type Brand<Value, Tag extends string> = Value & {
  readonly [brandSymbol]: Tag;
};
