/** Cooperative cancellation shared by the CPU and GPU optimizer drivers. */

/** Thrown when a run is stopped through its `AbortSignal`. */
export class AbortError extends Error {
  readonly name = "AbortError";
  constructor(message = "the optimization was cancelled") {
    super(message);
  }
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new AbortError();
}
