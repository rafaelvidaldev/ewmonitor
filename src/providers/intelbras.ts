import type { FetchLike, ProviderAdapter } from "../domain/adapter.js";
import type {
  NormalizedDailyEnergy,
  NormalizedReading,
  PlantRef,
} from "../domain/types.js";
import { explainIntelbrasError } from "./errors.js";
import {
  extractArray,
  mapIntelbrasDailyEnergy,
  mapIntelbrasInverter,
  mapIntelbrasPlantToPlantRef,
  mapIntelbrasReading,
  type IntelbrasInverterRaw,
  type IntelbrasMappedDevice,
  type IntelbrasPlantRaw,
} from "./intelbras.map.js";
import {
  PerEndpointQueue,
  withRateLimitBackoff,
  type SleepFn,
} from "./rate-limiter.js";

const INTELBRAS_DEFAULT_BASE_URL = "https://ens-server.intelbras.com.br/api";

export interface IntelbrasCredentials {
  email: string;
  plus: string;
}

export interface IntelbrasAdapterOptions {
  baseUrl?: string;
  credentials: IntelbrasCredentials;
  fetch?: FetchLike;
  minIntervalMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  sleep?: SleepFn;
  now?: () => Date;
}

export class IntelbrasApiError extends Error {
  constructor(
    message: string,
    public readonly httpStatus?: number
  ) {
    super(message);
    this.name = "IntelbrasApiError";
  }
}

/**
 * Intelbras Solar Plus adapter (`https://ens-server.intelbras.com.br/api/`).
 * Ported directly from verified endpoints in `solar-plus-intelbras` (PyPI 0.1.4):
 * - POST /login (body: { email }, header: plus) -> accessToken.accessJWT + exp
 * - GET /plants
 * - GET /plants/:id
 * - GET /plants/:id/inverters?limit=20&page=1
 * - GET /plants/:id/records?period=day&key=pac|energy_today&start_date=YYYY-MM-DD&end_date=YYYY-MM-DD
 */
export class IntelbrasAdapter implements ProviderAdapter {
  readonly provider = "intelbras" as const;

  private readonly baseUrl: string;
  private readonly credentials: IntelbrasCredentials;
  private readonly fetchImpl: FetchLike;
  private readonly queue: PerEndpointQueue;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly sleep?: SleepFn;
  private readonly now: () => Date;

  private jwtToken: string | null = null;
  private jwtExpiresAtMs = 0;
  private loginInFlight: Promise<string> | null = null;

  constructor(options: IntelbrasAdapterOptions) {
    this.baseUrl = (options.baseUrl?.trim() || INTELBRAS_DEFAULT_BASE_URL).replace(
      /\/+$/,
      ""
    );
    this.credentials = {
      email: options.credentials.email.trim(),
      plus: options.credentials.plus.trim(),
    };
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.maxRetries = options.maxRetries ?? 3;
    this.baseBackoffMs = options.baseBackoffMs ?? 1500;
    this.sleep = options.sleep;
    this.now = options.now ?? (() => new Date());
    this.queue = new PerEndpointQueue({
      minIntervalMs: options.minIntervalMs ?? 250,
      sleep: options.sleep,
      now: () => this.now().getTime(),
    });
  }

  private async ensureJwt(force = false): Promise<string> {
    if (!force && this.jwtToken && this.now().getTime() < this.jwtExpiresAtMs - 30_000) {
      return this.jwtToken;
    }
    if (this.loginInFlight) return this.loginInFlight;

    this.loginInFlight = this.queue
      .schedule("/login", async () => {
        const res = await this.fetchImpl(`${this.baseUrl}/login`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            plus: this.credentials.plus,
          },
          body: JSON.stringify({ email: this.credentials.email }),
        });

        const rawText = await res.text().catch(() => "");
        let body: {
          accessToken?: { accessJWT?: string; exp?: number };
          message?: string;
          error?: string;
        } = {};
        if (rawText) {
          try {
            body = JSON.parse(rawText);
          } catch {
            body = { message: rawText.slice(0, 200) };
          }
        }

        const jwt = body.accessToken?.accessJWT;
        if (!res.ok || !jwt) {
          throw new IntelbrasApiError(
            explainIntelbrasError({
              endpoint: "/login",
              httpStatus: res.status,
              rawMessage: body.message ?? body.error,
            }),
            res.status
          );
        }

        this.jwtToken = jwt;
        this.jwtExpiresAtMs =
          typeof body.accessToken?.exp === "number"
            ? body.accessToken.exp * 1000
            : this.now().getTime() + 15 * 60_000;
        return jwt;
      })
      .finally(() => {
        this.loginInFlight = null;
      });

    return this.loginInFlight;
  }

  private async getPath<T>(apiPath: string): Promise<T> {
    return withRateLimitBackoff(
      async () => {
        let jwt = await this.ensureJwt(false);

        const execute = (token: string) =>
          this.queue.schedule(apiPath.split("?")[0], async () => {
            const res = await this.fetchImpl(`${this.baseUrl}${apiPath}`, {
              method: "GET",
              headers: {
                accept: "application/json",
                Authorization: `Bearer ${token}`,
                plus: this.credentials.plus,
              },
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

        if (res.status === 401) {
          this.jwtToken = null;
          jwt = await this.ensureJwt(true);
          ({ res, body } = await execute(jwt));
        }

        if (!res.ok) {
          const msg =
            typeof body === "object" && body !== null && "message" in body
              ? String((body as { message?: unknown }).message ?? "")
              : undefined;
          throw new IntelbrasApiError(
            explainIntelbrasError({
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
          err instanceof IntelbrasApiError && err.httpStatus === 429,
      }
    );
  }

  async testConnection(): Promise<{ ok: true }> {
    await this.ensureJwt(true);
    await this.getPath("/plants");
    return { ok: true };
  }

  async listPlants(): Promise<PlantRef[]> {
    const res = await this.getPath<unknown>("/plants");
    const list = extractArray<IntelbrasPlantRaw>(res, [
      "plants",
      "data",
      "items",
    ]);
    return list
      .map(mapIntelbrasPlantToPlantRef)
      .filter((p) => p.providerPlantId !== "");
  }

  async listDevices(plants: PlantRef[]): Promise<IntelbrasMappedDevice[]> {
    const out: IntelbrasMappedDevice[] = [];
    for (const p of plants) {
      try {
        const res = await this.getPath<unknown>(
          `/plants/${encodeURIComponent(p.providerPlantId)}/inverters?limit=50&page=1`
        );
        const list = extractArray<IntelbrasInverterRaw>(res, [
          "inverters",
          "data",
          "items",
        ]);
        for (const inv of list) {
          out.push(mapIntelbrasInverter(p.providerPlantId, inv));
        }
      } catch {
        // Non-fatal: continue with remaining plants
      }
    }
    return out;
  }

  async fetchReadings(plants: PlantRef[]): Promise<NormalizedReading[]> {
    const now = this.now();
    const today = now.toISOString().slice(0, 10);
    const out: NormalizedReading[] = [];

    for (const p of plants) {
      const pid = encodeURIComponent(p.providerPlantId);
      const [detail, pacRecords] = await Promise.all([
        this.getPath<unknown>(`/plants/${pid}`).catch(() => ({})),
        this.getPath<unknown>(
          `/plants/${pid}/records?period=day&key=pac&start_date=${today}&end_date=${today}`
        ).catch(() => ({})),
      ]);
      out.push(mapIntelbrasReading(p.providerPlantId, detail, pacRecords, now));
    }

    return out;
  }

  async fetchDailyEnergy(
    plants: PlantRef[],
    day: string
  ): Promise<NormalizedDailyEnergy[]> {
    const out: NormalizedDailyEnergy[] = [];
    for (const p of plants) {
      const pid = encodeURIComponent(p.providerPlantId);
      const records = await this.getPath<unknown>(
        `/plants/${pid}/records?period=day&key=energy_today&start_date=${encodeURIComponent(
          day
        )}&end_date=${encodeURIComponent(day)}`
      );
      out.push(mapIntelbrasDailyEnergy(p.providerPlantId, day, records));
    }
    return out;
  }
}
