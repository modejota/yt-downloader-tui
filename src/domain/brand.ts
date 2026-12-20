declare const brandSymbol: unique symbol;

/** Nominal tag for primitive values without polluting `keyof` or runtime objects. */
export type Brand<Value, Tag extends string> = Value & {
  readonly [brandSymbol]: Tag;
};
