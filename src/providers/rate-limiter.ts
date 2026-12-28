import type { FetchLike } from "../domain/adapter.js";

export type SleepFn = (ms: number) => Promise<void>;

export const defaultSleep: SleepFn = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

export const DEFAULT_HTTP_TIMEOUT_MS = 15_000;

export async function fetchWithTimeout(
  fetchImpl: FetchLike,
  input: string | URL | Request,
  init?: RequestInit,
  timeoutMs = DEFAULT_HTTP_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init?.signal;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    controller.abort(new Error(`Request timeout after ${timeoutMs}ms`));
  }, timeoutMs);

  // Keep the deadline through the response body, not just the HTTP headers.
  // The provider APIs return small JSON payloads; buffer before releasing the timer.
  let onAbort: (() => void) | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(controller.signal.reason ?? new Error("Request aborted"));
    if (controller.signal.aborted) onAbort();
    else controller.signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([deadline, (async () => {
      const response = await fetchImpl(input, { ...init, signal: controller.signal });
      if (response.body === null) return response;
      const bytes = await response.arrayBuffer();
      return new Response(bytes, {
        status: response.status, statusText: response.statusText, headers: response.headers,
      });
    })()]);
  } finally {
    if (onAbort) controller.signal.removeEventListener("abort", onAbort);
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export function isRetryableHttpStatus(status?: number): boolean {
  return (
    status === 408 ||
    status === 429 ||
    (status !== undefined && status >= 500 && status <= 599)
  );
}

export function isTransientNetworkError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof TypeError) {
    // Node fetch throws TypeError ("fetch failed") on socket/DNS/TLS errors
    return true;
  }
  if (err instanceof Error) {
    if (err.name === "AbortError") return true;
    const msg = err.message.toLowerCase();
    if (
      msg.includes("timeout") ||
      msg.includes("timed out") ||
      msg.includes("fetch failed") ||
      msg.includes("econnreset") ||
      msg.includes("etimedout") ||
      msg.includes("enotfound") ||
      msg.includes("eai_again") ||
      msg.includes("socket") ||
      msg.includes("und_err")
    ) {
      return true;
    }
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    const code = cause?.code ?? (err as { code?: string }).code;
    if (
      typeof code === "string" &&
      /^(ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EPIPE|UND_ERR_)/i.test(
        code
      )
    ) {
      return true;
    }
  }
  return false;
}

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
  maxDelayMs?: number;
  sleep?: SleepFn;
  shouldRetry: (error: unknown) => boolean;
}

export async function withRateLimitBackoff<T>(
  fn: () => Promise<T>,
  options: BackoffOptions
): Promise<T> {
  const usesCustomSleep = options.sleep !== undefined;
  const sleep = options.sleep ?? defaultSleep;
  const maxDelayMs = options.maxDelayMs ?? 15_000;
  let attempt = 0;

  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= options.maxRetries || !options.shouldRetry(err)) {
        throw err;
      }
      const rawDelay = Math.min(
        maxDelayMs,
        options.baseDelayMs * Math.pow(2, attempt)
      );
      const delay = usesCustomSleep
        ? rawDelay
        : Math.round(rawDelay * (0.85 + Math.random() * 0.3));
      attempt += 1;
      await sleep(delay);
    }
  }
}

export async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results: R[] = new Array(items.length);
  let nextIdx = 0;
  const workers = Array.from(
    { length: Math.min(Math.max(1, concurrency), items.length) },
    async () => {
      while (true) {
        const i = nextIdx;
        nextIdx += 1;
        if (i >= items.length) return;
        results[i] = await worker(items[i], i);
      }
    }
  );
  await Promise.all(workers);
  return results;
}

/**
 * Runs `worker` for every item with bounded concurrency, isolating single-item
 * failures. Only throws (re-throwing the first error) if EVERY item fails.
 */
export async function collectWithIsolation<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R | null | undefined>
): Promise<R[]> {
  if (items.length === 0) return [];
  let firstError: unknown = null;
  let failureCount = 0;

  const raw = await runWithConcurrency(items, concurrency, async (item) => {
    try {
      return await worker(item);
    } catch (err) {
      failureCount += 1;
      if (firstError === null) firstError = err;
      return null;
    }
  });

  if (failureCount === items.length && firstError !== null) {
    throw firstError;
  }

  return raw.filter((v): v is R => v !== null && v !== undefined);
}
