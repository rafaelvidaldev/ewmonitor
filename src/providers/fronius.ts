import type { FetchLike, ProviderAdapter } from "../domain/adapter.js";
import type {
  NormalizedDailyEnergy,
  NormalizedInverterReading,
  NormalizedReading,
  PlantRef,
} from "../domain/types.js";
import { explainFroniusError } from "./errors.js";
import {
  mapFroniusAggrToDailyEnergy,
  mapFroniusDevice,
  mapFroniusFlowToReading,
  mapFroniusHistPointToInverterReading,
  mapFroniusPvSystemToPlantRef,
  type FroniusAggrDataResponse,
  type FroniusDeviceRaw,
  type FroniusFlowDataResponse,
  type FroniusHistDataResponse,
  type FroniusMappedDevice,
  type FroniusPvSystemRaw,
} from "./fronius.map.js";
import {
  PerEndpointQueue,
  withRateLimitBackoff,
  type SleepFn,
} from "./rate-limiter.js";

const FRONIUS_DEFAULT_BASE_URL = "https://api.solarweb.com/swqapi";

export interface FroniusCredentials {
  accessKeyId: string;
  accessKeyValue: string;
  /** Optional Solar.web user email for JWT authentication (/iam/jwt) */
  userId?: string;
  /** Optional Solar.web password for JWT authentication (/iam/jwt) */
  password?: string;
}

export interface FroniusAdapterOptions {
  baseUrl?: string;
  credentials: FroniusCredentials;
  fetch?: FetchLike;
  minIntervalMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  sleep?: SleepFn;
  now?: () => Date;
}

export class FroniusApiError extends Error {
  constructor(
    message: string,
    public readonly httpStatus?: number
  ) {
    super(message);
    this.name = "FroniusApiError";
  }
}

function normalizeBaseUrl(raw?: string): string {
  const trimmed = (raw ?? FRONIUS_DEFAULT_BASE_URL).trim().replace(/\/+$/, "");
  if (!trimmed) return FRONIUS_DEFAULT_BASE_URL;
  // If the user pasted the management portal URL, point queries to the Query API root
  if (trimmed === "https://api-mgmt.solarweb.com") {
    return FRONIUS_DEFAULT_BASE_URL;
  }
  return trimmed;
}

export class FroniusAdapter implements ProviderAdapter {
  readonly provider = "fronius" as const;

  private readonly baseUrl: string;
  private readonly credentials: FroniusCredentials;
  private readonly fetchImpl: FetchLike;
  private readonly queue: PerEndpointQueue;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly sleep?: SleepFn;
  private readonly now: () => Date;

  private jwtToken: string | null = null;
  private jwtInFlight: Promise<string | null> | null = null;

  constructor(options: FroniusAdapterOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.credentials = options.credentials;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.maxRetries = options.maxRetries ?? 3;
    this.baseBackoffMs = options.baseBackoffMs ?? 1500;
    this.sleep = options.sleep;
    this.now = options.now ?? (() => new Date());
    this.queue = new PerEndpointQueue({
      minIntervalMs: options.minIntervalMs ?? 500,
      sleep: options.sleep,
      now: () => this.now().getTime(),
    });
  }

  private baseHeaders(jwt?: string | null): Record<string, string> {
    return {
      accept: "application/json",
      "content-type": "application/json",
      AccessKeyId: this.credentials.accessKeyId.trim(),
      AccessKeyValue: this.credentials.accessKeyValue.trim(),
      ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
    };
  }

  private hasJwtCredentials(): boolean {
    return Boolean(
      this.credentials.userId?.trim() && this.credentials.password
    );
  }

  private async ensureJwt(force = false): Promise<string | null> {
    if (!this.hasJwtCredentials()) return null;
    if (!force && this.jwtToken) return this.jwtToken;
    if (this.jwtInFlight) return this.jwtInFlight;

    this.jwtInFlight = this.queue
      .schedule("/iam/jwt", async () => {
        const res = await this.fetchImpl(`${this.baseUrl}/iam/jwt`, {
          method: "POST",
          headers: this.baseHeaders(null),
          body: JSON.stringify({
            userId: this.credentials.userId!.trim(),
            password: this.credentials.password!,
          }),
        });

        const rawText = await res.text().catch(() => "");
        let body: { jwtToken?: string; message?: string } = {};
        if (rawText) {
          try {
            body = JSON.parse(rawText) as {
              jwtToken?: string;
              message?: string;
            };
          } catch {
            body = { message: rawText.slice(0, 200) };
          }
        }

        if (!res.ok || !body.jwtToken) {
          throw new FroniusApiError(
            explainFroniusError({
              endpoint: "/iam/jwt",
              httpStatus: res.status,
              rawMessage: body.message,
            }),
            res.status
          );
        }

        this.jwtToken = body.jwtToken;
        return body.jwtToken;
      })
      .finally(() => {
        this.jwtInFlight = null;
      });

    return this.jwtInFlight;
  }

  private async getPath<T>(apiPath: string): Promise<T> {
    return withRateLimitBackoff(
      async () => {
        let jwt = await this.ensureJwt(false);

        const execute = (token: string | null) =>
          this.queue.schedule(apiPath.split("?")[0], async () => {
            const res = await this.fetchImpl(`${this.baseUrl}${apiPath}`, {
              method: "GET",
              headers: this.baseHeaders(token),
            });
            const rawText = await res.text().catch(() => "");
            let body: unknown = {};
            if (rawText) {
              try {
                body = JSON.parse(rawText);
              } catch {
                body = { message: rawText.slice(0, 200) };
              }
            }
            return { res, body };
          });

        let { res, body } = await execute(jwt);

        if (res.status === 401 && this.hasJwtCredentials()) {
          this.jwtToken = null;
          jwt = await this.ensureJwt(true);
          ({ res, body } = await execute(jwt));
        }

        if (!res.ok) {
          const msg =
            typeof body === "object" && body !== null && "message" in body
              ? String((body as { message?: unknown }).message ?? "")
              : undefined;
          throw new FroniusApiError(
            explainFroniusError({
              endpoint: apiPath,
              httpStatus: res.status,
              rawMessage: msg,
            }),
            res.status
          );
        }

        return body as T;
      },
      {
        maxRetries: this.maxRetries,
        baseDelayMs: this.baseBackoffMs,
        sleep: this.sleep,
        shouldRetry: (err) =>
          err instanceof FroniusApiError && err.httpStatus === 429,
      }
    );
  }

  async testConnection(): Promise<{ ok: true }> {
    await this.getPath("/pvsystems?offset=0&limit=1");
    return { ok: true };
  }

  async listPlants(): Promise<PlantRef[]> {
    const all: PlantRef[] = [];
    const limit = 100;
    let offset = 0;

    while (true) {
      const res = await this.getPath<{
        pvSystems?: FroniusPvSystemRaw[];
        links?: { totalItemsCount?: number };
      }>(`/pvsystems?offset=${offset}&limit=${limit}`);

      const list = res.pvSystems ?? [];
      for (const sys of list) {
        all.push(mapFroniusPvSystemToPlantRef(sys));
      }

      const total = res.links?.totalItemsCount ?? all.length;
      if (all.length >= total || list.length < limit) {
        break;
      }
      offset += limit;
    }

    return all;
  }

  private async runWithConcurrency<T, R>(
    items: T[],
    concurrency: number,
    worker: (item: T) => Promise<R>
  ): Promise<R[]> {
    if (items.length === 0) return [];
    const results: R[] = new Array(items.length);
    let nextIdx = 0;
    const workers = Array.from(
      { length: Math.min(concurrency, items.length) },
      async () => {
        while (true) {
          const i = nextIdx;
          nextIdx += 1;
          if (i >= items.length) return;
          results[i] = await worker(items[i]);
        }
      }
    );
    await Promise.all(workers);
    return results;
  }

  async listDevices(plants: PlantRef[]): Promise<FroniusMappedDevice[]> {
    const batches = await this.runWithConcurrency(plants, 10, async (p) => {
      const res = await this.getPath<{ devices?: FroniusDeviceRaw[] }>(
        `/pvsystems/${encodeURIComponent(p.providerPlantId)}/devices`
      );
      return (res.devices ?? []).map((dev) =>
        mapFroniusDevice(p.providerPlantId, dev)
      );
    });
    return batches.flat();
  }

  async fetchReadings(plants: PlantRef[]): Promise<NormalizedReading[]> {
    return this.runWithConcurrency(plants, 10, async (p) => {
      const flow = await this.getPath<FroniusFlowDataResponse>(
        `/pvsystems/${encodeURIComponent(p.providerPlantId)}/flowdata`
      );
      return mapFroniusFlowToReading(p.providerPlantId, flow, this.now());
    });
  }

  async fetchInverterReadings(
    inverters: Array<{ providerPlantId: string; providerDeviceId: string }>,
    windowMinutes = 240
  ): Promise<NormalizedInverterReading[]> {
    const now = this.now();
    const fmt = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
    const from = fmt(new Date(now.getTime() - windowMinutes * 60_000));
    const to = fmt(now);

    const batches = await this.runWithConcurrency(inverters, 10, async (inv) => {
      try {
        const hist = await this.getPath<FroniusHistDataResponse>(
          `/pvsystems/${encodeURIComponent(
            inv.providerPlantId
          )}/devices/${encodeURIComponent(
            inv.providerDeviceId
          )}/histdata?from=${encodeURIComponent(from)}&to=${encodeURIComponent(
            to
          )}&limit=100`
        );
        return (hist.data ?? []).map((pt) =>
          mapFroniusHistPointToInverterReading(
            inv.providerPlantId,
            inv.providerDeviceId,
            pt
          )
        );
      } catch {
        // One offline inverter never stops the batch
        return [];
      }
    });
    return batches.flat();
  }

  async fetchDailyEnergy(
    plants: PlantRef[],
    day: string
  ): Promise<NormalizedDailyEnergy[]> {
    return this.runWithConcurrency(plants, 10, async (p) => {
      const aggr = await this.getPath<FroniusAggrDataResponse>(
        `/pvsystems/${encodeURIComponent(
          p.providerPlantId
        )}/aggrdata?from=${encodeURIComponent(day)}&to=${encodeURIComponent(
          day
        )}`
      );
      return mapFroniusAggrToDailyEnergy(p.providerPlantId, day, aggr);
    });
  }
}
