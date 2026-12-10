import crypto from "node:crypto";
import type { FetchLike, ProviderAdapter } from "../domain/adapter.js";
import type {
  NormalizedDailyEnergy,
  NormalizedReading,
  PlantRef,
} from "../domain/types.js";
import {
  mapFoxEssDeviceToPlantRef,
  mapFoxEssRealQueryToReading,
  mapFoxEssReportToDailyEnergy,
  type FoxEssDeviceRaw,
  type FoxEssRealQueryResult,
  type FoxEssReportItem,
} from "./foxess.map.js";
import {
  PerEndpointQueue,
  withRateLimitBackoff,
  type SleepFn,
} from "./rate-limiter.js";

const FOXESS_DEFAULT_BASE_URL = "https://www.foxesscloud.com";
const FOXESS_ERRNO_OK = 0;
const FOXESS_ERRNO_RATE_LIMIT = 40400;

export interface FoxEssCredentials {
  apiKey: string;
}

export interface FoxEssAdapterOptions {
  baseUrl?: string;
  credentials: FoxEssCredentials;
  fetch?: FetchLike;
  minIntervalMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  sleep?: SleepFn;
  now?: () => Date;
}

export class FoxEssApiError extends Error {
  constructor(
    message: string,
    public readonly errno?: number,
    public readonly httpStatus?: number
  ) {
    super(message);
    this.name = "FoxEssApiError";
  }
}

interface FoxEssEnvelope<T> {
  errno?: number;
  msg?: string;
  result?: T;
}

/**
 * FoxCloud Open API signature:
 * md5(`${path}\r\n${token}\r\n${timestamp}`) in lowercase hex.
 */
export function buildFoxEssSignature(
  apiPath: string,
  apiKey: string,
  timestampMs: string
): string {
  const stringToSign = `${apiPath}\r\n${apiKey}\r\n${timestampMs}`;
  return crypto.createHash("md5").update(stringToSign, "utf8").digest("hex");
}

export class FoxEssAdapter implements ProviderAdapter {
  readonly provider = "foxess" as const;

  private readonly baseUrl: string;
  private readonly credentials: FoxEssCredentials;
  private readonly fetchImpl: FetchLike;
  private readonly queue: PerEndpointQueue;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly sleep?: SleepFn;
  private readonly now: () => Date;

  constructor(options: FoxEssAdapterOptions) {
    this.baseUrl = (options.baseUrl ?? FOXESS_DEFAULT_BASE_URL)
      .trim()
      .replace(/\/+$/, "");
    this.credentials = options.credentials;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.maxRetries = options.maxRetries ?? 3;
    this.baseBackoffMs = options.baseBackoffMs ?? 2000;
    this.sleep = options.sleep;
    this.now = options.now ?? (() => new Date());
    this.queue = new PerEndpointQueue({
      minIntervalMs: options.minIntervalMs ?? 1200,
      sleep: options.sleep,
      now: () => this.now().getTime(),
    });
  }

  private async postPath<T>(
    apiPath: string,
    payload: Record<string, unknown>
  ): Promise<T> {
    return withRateLimitBackoff(
      () =>
        this.queue.schedule(apiPath, async () => {
          const timestamp = String(this.now().getTime());
          const signature = buildFoxEssSignature(
            apiPath,
            this.credentials.apiKey,
            timestamp
          );

          const res = await this.fetchImpl(`${this.baseUrl}${apiPath}`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              token: this.credentials.apiKey,
              timestamp,
              signature,
              lang: "en",
            },
            body: JSON.stringify(payload),
          });

          const body = (await res.json().catch(() => ({}))) as FoxEssEnvelope<T>;

          if (res.status === 429 || body.errno === FOXESS_ERRNO_RATE_LIMIT) {
            throw new FoxEssApiError(
              `FoxESS rate limit on ${apiPath} (http=${res.status}, errno=${body.errno ?? "none"})`,
              body.errno ?? FOXESS_ERRNO_RATE_LIMIT,
              res.status
            );
          }

          if (!res.ok || (body.errno !== undefined && body.errno !== FOXESS_ERRNO_OK)) {
            throw new FoxEssApiError(
              `FoxESS ${apiPath} error (http=${res.status}, errno=${body.errno ?? "none"}): ${body.msg ?? "unknown"}`,
              body.errno,
              res.status
            );
          }

          return body.result as T;
        }),
      {
        maxRetries: this.maxRetries,
        baseDelayMs: this.baseBackoffMs,
        sleep: this.sleep,
        shouldRetry: (err) =>
          err instanceof FoxEssApiError &&
          (err.errno === FOXESS_ERRNO_RATE_LIMIT || err.httpStatus === 429),
      }
    );
  }

  async testConnection(): Promise<{ ok: true }> {
    await this.postPath("/op/v0/device/list", { currentPage: 1, pageSize: 1 });
    return { ok: true };
  }

  async listPlants(): Promise<PlantRef[]> {
    const all: PlantRef[] = [];
    let currentPage = 1;
    const pageSize = 100;

    while (true) {
      const result = await this.postPath<{
        data?: FoxEssDeviceRaw[];
        total?: number;
      }>("/op/v0/device/list", { currentPage, pageSize });

      const rows = result?.data ?? [];
      for (const dev of rows) {
        all.push(mapFoxEssDeviceToPlantRef(dev));
      }

      const total = result?.total ?? rows.length;
      if (all.length >= total || rows.length < pageSize) {
        break;
      }
      currentPage += 1;
    }

    return all;
  }

  async fetchReadings(plants: PlantRef[]): Promise<NormalizedReading[]> {
    const readings: NormalizedReading[] = [];

    for (const plant of plants) {
      const result = await this.postPath<FoxEssRealQueryResult[]>(
        "/op/v0/device/real/query",
        { sn: plant.providerPlantId, variables: [] }
      );

      const first = result?.[0];
      if (first) {
        readings.push(
          mapFoxEssRealQueryToReading(plant.providerPlantId, first, this.now())
        );
      }
    }

    return readings;
  }

  async fetchDailyEnergy(
    plants: PlantRef[],
    day: string
  ): Promise<NormalizedDailyEnergy[]> {
    const [yearStr, monthStr, dayStr] = day.split("-");
    const year = Number(yearStr);
    const month = Number(monthStr);
    const dayNum = Number(dayStr);

    const out: NormalizedDailyEnergy[] = [];

    for (const plant of plants) {
      const items = await this.postPath<FoxEssReportItem[]>(
        "/op/v0/device/report/query",
        {
          sn: plant.providerPlantId,
          year,
          month,
          day: dayNum,
          dimension: "day",
          variables: ["generation", "feedin", "gridConsumption", "loads"],
        }
      );

      out.push(
        mapFoxEssReportToDailyEnergy(plant.providerPlantId, day, items ?? [])
      );
    }

    return out;
  }
}
