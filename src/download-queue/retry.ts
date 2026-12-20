import { isRetryableError } from "@/errors/domain-error";

/** Injectable clock so tests can skip real backoff waits. Defaults to a real timer. */
export type Delay = (milliseconds: number, signal?: AbortSignal) => Promise<void>;

export const realDelay: Delay = (milliseconds, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);

      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);

    signal?.addEventListener("abort", onAbort, { once: true });
  });

/** One backoff wait between consecutive attempts: four attempts in total. */
const RETRY_DELAYS_MS = [2000, 4000, 8000] as const;

export type RetryOptions = {
  readonly delay: Delay;
  readonly signal?: AbortSignal;
  readonly onRetry?: (attempt: number, maxAttempts: number) => void;
};

function isDelay(value: Delay | RetryOptions): value is Delay {
  return typeof value === "function";
}

/**
 * Runs `operation`, retrying transient DomainErrors (network, rate-limited) with exponential
 * backoff; anything else fails fast. Cancelling `signal` aborts any in-flight backoff immediately.
 */
export async function withNetworkRetry<Result>(
  operation: () => Promise<Result>,
  optionsOrDelay: Delay | RetryOptions,
): Promise<Result> {
  const { delay, signal, onRetry }: RetryOptions = isDelay(optionsOrDelay)
    ? { delay: optionsOrDelay }
    : optionsOrDelay;

  const maxAttempts = RETRY_DELAYS_MS.length + 1;

  for (let index = 0; index < RETRY_DELAYS_MS.length; index += 1) {
    try {
      return await operation();
    } catch (cause) {
      if (signal?.aborted || !isRetryableError(cause)) throw cause;
    }

    onRetry?.(index + 2, maxAttempts);
    await delay(RETRY_DELAYS_MS[index]!, signal);
  }

  return operation();
}
