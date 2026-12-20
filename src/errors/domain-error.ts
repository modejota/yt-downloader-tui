export type DomainErrorContextMap = {
  readonly "video-unavailable": Readonly<{ videoId?: string; input?: string; status?: string }>;
  readonly "unsupported-source": Readonly<{ videoId?: string; playlistId?: string }>;
  readonly network: Readonly<{
    url?: string;
    status?: string;
    videoId?: string;
    playlistId?: string;
    query?: string;
    detail?: string;
  }>;
  readonly "rate-limited": Readonly<{ url?: string; videoId?: string; status?: string }>;
  readonly "disk-space": Readonly<{ path: string }>;
  readonly "filesystem-permission": Readonly<{ path: string }>;
  readonly "format-unavailable": Readonly<{ videoId?: string }>;
  readonly conversion: Readonly<{
    reasons?: string;
    message?: string;
    url?: string;
    status?: string;
  }>;
  readonly unknown: Readonly<Record<string, string>>;
};

export type DomainErrorKind = keyof DomainErrorContextMap;

const RETRYABLE_KINDS: ReadonlySet<DomainErrorKind> = new Set(["network", "rate-limited"]);

export function isRetryableError(cause: unknown): boolean {
  return cause instanceof DomainError && cause.retryable;
}

export class DomainError<Kind extends DomainErrorKind = DomainErrorKind> extends Error {
  readonly kind: Kind;
  readonly context: DomainErrorContextMap[Kind];
  readonly retryable: boolean;

  constructor(
    kind: Kind,
    message: string,
    // JUSTIFICATION: callers with empty/optional context omit the third argument; required contexts are enforced by DomainErrorContextMap[Kind].
    context: DomainErrorContextMap[Kind] = {} as DomainErrorContextMap[Kind],
  ) {
    super(message);
    this.name = "DomainError";
    this.kind = kind;
    this.context = context;
    this.retryable = RETRYABLE_KINDS.has(kind);
  }
}
