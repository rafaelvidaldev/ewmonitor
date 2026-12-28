import crypto from "node:crypto";
import type { FetchLike, ProviderAdapter } from "../domain/adapter.js";
import type {
  NormalizedDailyEnergy,
  NormalizedInverterReading,
  NormalizedReading,
  PlantRef,
} from "../domain/types.js";
import { explainFoxEssError } from "./errors.js";
import {
  mapFoxEssDevice,
  mapFoxEssDeviceToPlantRef,
  mapFoxEssRealQueryToInverterReading,
  mapFoxEssRealQueryToReading,
  mapFoxEssReportToDailyEnergy,
  type FoxEssDeviceRaw,
  type FoxEssMappedDevice,
  type FoxEssRealQueryResult,
  type FoxEssReportItem,
} from "./foxess.map.js";
import {
  collectWithIsolation,
  fetchWithTimeout,
  isRetryableHttpStatus,
  isTransientNetworkError,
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
          const apiKey = this.credentials.apiKey.trim();
          const signature = buildFoxEssSignature(apiPath, apiKey, timestamp);

          const res = await fetchWithTimeout(
            this.fetchImpl,
            `${this.baseUrl}${apiPath}`,
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "user-agent": "EnergieWendeMonitor/1.0",
                token: this.credentials.apiKey.trim(),
                timestamp,
                signature,
                lang: "en",
              },
              body: JSON.stringify(payload),
            }
          );

          const rawText = await res.text().catch(() => "");
          let body: FoxEssEnvelope<T> = {};
          if (rawText) {
            try {
              body = JSON.parse(rawText) as FoxEssEnvelope<T>;
            } catch {
              body = { msg: rawText.slice(0, 200) };
            }
          }

          if (res.status === 429 || body.errno === FOXESS_ERRNO_RATE_LIMIT) {
            throw new FoxEssApiError(
              explainFoxEssError({
                endpoint: apiPath,
                httpStatus: res.status,
                errno: body.errno ?? FOXESS_ERRNO_RATE_LIMIT,
                rawMessage: body.msg,
              }),
              body.errno ?? FOXESS_ERRNO_RATE_LIMIT,
              res.status
            );
          }

          if (!res.ok || (body.errno !== undefined && body.errno !== FOXESS_ERRNO_OK)) {
            throw new FoxEssApiError(
              explainFoxEssError({
                endpoint: apiPath,
                httpStatus: res.status,
                errno: body.errno,
                rawMessage: body.msg,
              }),
              body.errno,
              res.status
            );
          }

          if (body.errno !== FOXESS_ERRNO_OK || body.result === undefined || body.result === null) {
            throw new FoxEssApiError("Fox ESS retornou uma resposta sem confirmação ou sem resultado válido.", body.errno, res.status);
          }
          return body.result as T;
        }),
      {
        maxRetries: this.maxRetries,
        baseDelayMs: this.baseBackoffMs,
        sleep: this.sleep,
        shouldRetry: (err) =>
          isTransientNetworkError(err) ||
          (err instanceof FoxEssApiError &&
            (err.errno === FOXESS_ERRNO_RATE_LIMIT ||
              isRetryableHttpStatus(err.httpStatus))),
      }
    );
  }

  async testConnection(): Promise<{ ok: true }> {
    await this.postPath("/op/v0/device/list", { currentPage: 1, pageSize: 10 });
    return { ok: true };
  }

  async listPlants(): Promise<PlantRef[]> {
    const all: PlantRef[] = [];
    let currentPage = 1;
    const pageSize = 50;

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

  async listDevices(plants: PlantRef[]): Promise<FoxEssMappedDevice[]> {
    return plants.map((p) =>
      mapFoxEssDevice(
        (p.raw as FoxEssDeviceRaw | undefined) ?? {
          deviceSN: p.providerPlantId,
          stationName: p.name,
        }
      )
    );
  }

  async fetchInverterReadings(
    inverters: Array<{ providerPlantId: string; providerDeviceId: string }>
  ): Promise<NormalizedInverterReading[]> {
    const out: NormalizedInverterReading[] = [];
    for (const inv of inverters) {
      try {
        const result = await this.postPath<FoxEssRealQueryResult[]>(
          "/op/v0/device/real/query",
          { sn: inv.providerDeviceId, variables: [] }
        );
        const first = result?.[0];
        if (first) {
          out.push(
            mapFoxEssRealQueryToInverterReading(
              inv.providerDeviceId,
              first,
              this.now()
            )
          );
        }
      } catch {
        // Error on one inverter never stops the batch
      }
    }
    return out;
  }

  async fetchReadings(plants: PlantRef[]): Promise<NormalizedReading[]> {
    return collectWithIsolation(plants, 1, async (plant) => {
      const result = await this.postPath<FoxEssRealQueryResult[]>(
        "/op/v0/device/real/query",
        { sn: plant.providerPlantId, variables: [] }
      );

      const first = Array.isArray(result) ? result[0] : undefined;
      if (!first || !Array.isArray(first.datas) || first.datas.length === 0) {
        throw new FoxEssApiError("Fox ESS retornou telemetria vazia.");
      }
      if (first.deviceSN && first.deviceSN !== plant.providerPlantId) {
        throw new FoxEssApiError("Fox ESS retornou dados de outro dispositivo.");
      }
      // The request time is not the measurement time. Never mark old/unknown data as fresh.
      if (!first.time || !Number.isFinite(new Date(first.time).getTime())) {
        throw new FoxEssApiError("Fox ESS retornou telemetria sem horário de medição válido.");
      }
      return mapFoxEssRealQueryToReading(plant.providerPlantId, first, this.now());
    });
  }

  async fetchDailyEnergy(
    plants: PlantRef[],
    day: string
  ): Promise<NormalizedDailyEnergy[]> {
    const [yearStr, monthStr, dayStr] = day.split("-");
    const year = Number(yearStr);
    const month = Number(monthStr);
    const dayNum = Number(dayStr);

    return collectWithIsolation(plants, 1, async (plant) => {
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

      return mapFoxEssReportToDailyEnergy(
        plant.providerPlantId,
        day,
        items ?? []
      );
    });
  }
}
