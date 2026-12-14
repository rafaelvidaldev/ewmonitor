import { describe, expect, it, vi } from "vitest";
import {
  fetchWithTimeout,
  isRetryableHttpStatus,
  isTransientNetworkError,
  withRateLimitBackoff,
} from "../rate-limiter.js";

describe("rate-limiter & HTTP resilience", () => {
  it("aborts a hung request when timeoutMs expires", async () => {
    const mockFetch = vi.fn(
      (_input: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(init.signal?.reason ?? new Error("Aborted"));
          });
        })
    );

    await expect(
      fetchWithTimeout(mockFetch, "https://example.com/slow", undefined, 25)
    ).rejects.toThrow(/timeout after 25ms/i);
  });

  it("retries transient network and 502/503 errors with exponential backoff and stops after maxRetries", async () => {
    const delays: number[] = [];
    let attempts = 0;

    const okResult = await withRateLimitBackoff(
      async () => {
        attempts += 1;
        if (attempts === 1) throw new TypeError("fetch failed");
        if (attempts === 2) throw { status: 503 };
        return "ok";
      },
      {
        maxRetries: 3,
        baseDelayMs: 100,
        sleep: async (ms) => {
          delays.push(ms);
        },
        shouldRetry: (err) =>
          isTransientNetworkError(err) ||
          isRetryableHttpStatus((err as { status?: number })?.status),
      }
    );

    expect(okResult).toBe("ok");
    expect(attempts).toBe(3);
    expect(delays).toEqual([100, 200]);

    let failAttempts = 0;
    await expect(
      withRateLimitBackoff(
        async () => {
          failAttempts += 1;
          throw new Error("ECONNRESET");
        },
        {
          maxRetries: 2,
          baseDelayMs: 50,
          sleep: async () => {},
          shouldRetry: (err) => isTransientNetworkError(err),
        }
      )
    ).rejects.toThrow("ECONNRESET");
    expect(failAttempts).toBe(3);
  });
});
