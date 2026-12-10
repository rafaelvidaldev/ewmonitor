export type SleepFn = (ms: number) => Promise<void>;

export const defaultSleep: SleepFn = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

export interface EndpointQueueOptions {
  minIntervalMs: number;
  sleep?: SleepFn;
  now?: () => number;
}

/**
 * Serializes calls per endpoint key and enforces a minimum interval between calls.
 * Used to respect strict per-endpoint rate limits (Huawei Northbound & FoxCloud Open API).
 */
export class PerEndpointQueue {
  private readonly minIntervalMs: number;
  private readonly sleep: SleepFn;
  private readonly now: () => number;
  private readonly tails = new Map<string, Promise<void>>();
  private readonly lastRunAt = new Map<string, number>();

  constructor(options: EndpointQueueOptions) {
    this.minIntervalMs = options.minIntervalMs;
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? (() => Date.now());
  }

  schedule<T>(endpointKey: string, task: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(endpointKey) ?? Promise.resolve();

    const run = prev.then(async () => {
      if (this.minIntervalMs > 0) {
        const last = this.lastRunAt.get(endpointKey);
        if (last !== undefined) {
          const elapsed = this.now() - last;
          if (elapsed < this.minIntervalMs) {
            await this.sleep(this.minIntervalMs - elapsed);
          }
        }
      }

      this.lastRunAt.set(endpointKey, this.now());
      return task();
    });

    // Keep the chain alive even if a task rejects
    this.tails.set(
      endpointKey,
      run.then(
        () => undefined,
        () => undefined
      )
    );

    return run;
  }
}

export interface BackoffOptions {
  maxRetries: number;
  baseDelayMs: number;
  sleep?: SleepFn;
  shouldRetry: (error: unknown) => boolean;
}

export async function withRateLimitBackoff<T>(
  fn: () => Promise<T>,
  options: BackoffOptions
): Promise<T> {
  const sleep = options.sleep ?? defaultSleep;
  let attempt = 0;

  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= options.maxRetries || !options.shouldRetry(err)) {
        throw err;
      }
      const delay = options.baseDelayMs * Math.pow(2, attempt);
      attempt += 1;
      await sleep(delay);
    }
  }
}
