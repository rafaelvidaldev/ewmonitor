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
  collectWithIsolation,
  fetchWithTimeout,
  isRetryableHttpStatus,
  isTransientNetworkError,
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
  cachedSession?: { jwtToken: string; jwtExpiresAtMs: number } | null;
  onSessionUpdate?: (
    session: { jwtToken: string; jwtExpiresAtMs: number } | null
  ) => void;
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
 * Intelbras Solar Plus adapter (`https://ens-server.intelbras.com.br/api`).
 * Supports BOTH end-user accounts and Business / Integrator accounts:
 * 1. POST /login (body: { email }, header: plus) -> accessToken.accessJWT + user.id
 * 2. GET /v2/users/:userId/business-accounts -> if business account exists,
 *    POST /v2/change-session { code } to elevate JWT to Business Account scope!
 * 3. GET /v2/plants?limit=50&page=1 (paginated `rows`)
 * 4. GET /v2/plants/:id, /v2/plants/:id/inverters, /v2/plants/:id/records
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
  private readonly onSessionUpdate?: (
    session: { jwtToken: string; jwtExpiresAtMs: number } | null
  ) => void;

  constructor(options: IntelbrasAdapterOptions) {
    // Normalize base URL to end at `/api` (strips trailing `/v2` if user pasted it)
    const rawBase = (
      options.baseUrl?.trim() || INTELBRAS_DEFAULT_BASE_URL
    ).replace(/\/+$/, "");
    this.baseUrl = rawBase.replace(/\/v2$/i, "");
    this.credentials = {
      email: options.credentials.email.trim(),
      plus: options.credentials.plus.trim(),
    };
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.maxRetries = options.maxRetries ?? 3;
    this.baseBackoffMs = options.baseBackoffMs ?? 1500;
    this.sleep = options.sleep;
    this.now = options.now ?? (() => new Date());
    this.jwtToken = options.cachedSession?.jwtToken ?? null;
    this.jwtExpiresAtMs = options.cachedSession?.jwtExpiresAtMs ?? 0;
    this.onSessionUpdate = options.onSessionUpdate;
    this.queue = new PerEndpointQueue({
      minIntervalMs: options.minIntervalMs ?? 250,
      sleep: options.sleep,
      now: () => this.now().getTime(),
    });
  }

  private async ensureJwt(force = false): Promise<string> {
    if (
      !force &&
      this.jwtToken &&
      this.now().getTime() < this.jwtExpiresAtMs - 30_000
    ) {
      return this.jwtToken;
    }
    if (this.loginInFlight) return this.loginInFlight;

    this.loginInFlight = this.queue
      .schedule("/login", async () => {
        const res = await fetchWithTimeout(
          this.fetchImpl,
          `${this.baseUrl}/login`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              plus: this.credentials.plus,
            },
            body: JSON.stringify({ email: this.credentials.email }),
          }
        );

        const rawText = await res.text().catch(() => "");
        let body: {
          accessToken?: { accessJWT?: string; exp?: number };
          user?: { id?: number | string };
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

        let jwt = body.accessToken?.accessJWT;
        let exp = body.accessToken?.exp;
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

        // If this user belongs to a Business Account (integrator), elevate session via /v2/change-session
        const userId = body.user?.id;
        if (userId !== undefined && userId !== null) {
          try {
            const baRes = await fetchWithTimeout(
              this.fetchImpl,
              `${this.baseUrl}/v2/users/${encodeURIComponent(String(userId))}/business-accounts`,
              {
                method: "GET",
                headers: {
                  accept: "application/json",
                  Authorization: `Bearer ${jwt}`,
                  plus: this.credentials.plus,
                },
              }
            );
            if (baRes.ok) {
              const baList = (await baRes.json().catch(() => [])) as Array<{
                code?: string;
              }>;
              const firstCode = Array.isArray(baList) ? baList[0]?.code : null;
              if (firstCode) {
                const csRes = await fetchWithTimeout(
                  this.fetchImpl,
                  `${this.baseUrl}/v2/change-session`,
                  {
                    method: "POST",
                    headers: {
                      "content-type": "application/json",
                      accept: "application/json",
                      Authorization: `Bearer ${jwt}`,
                      plus: this.credentials.plus,
                    },
                    body: JSON.stringify({ code: String(firstCode) }),
                  }
                );
                if (csRes.ok) {
                  const csBody = (await csRes.json().catch(() => ({}))) as {
                    accessToken?: { accessJWT?: string; exp?: number };
                  };
                  if (csBody.accessToken?.accessJWT) {
                    jwt = csBody.accessToken.accessJWT;
                    exp = csBody.accessToken.exp ?? exp;
                  }
                }
              }
            }
          } catch {
            // Keep base user JWT if business-accounts lookup is unavailable
          }
        }

        this.jwtToken = jwt;
        this.jwtExpiresAtMs =
          typeof exp === "number"
            ? exp * 1000
            : this.now().getTime() + 15 * 60_000;
        this.onSessionUpdate?.({
          jwtToken: this.jwtToken,
          jwtExpiresAtMs: this.jwtExpiresAtMs,
        });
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
            const res = await fetchWithTimeout(
              this.fetchImpl,
              `${this.baseUrl}${apiPath}`,
              {
                method: "GET",
                headers: {
                  accept: "application/json",
                  Authorization: `Bearer ${token}`,
                  plus: this.credentials.plus,
                },
              }
            );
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
          isTransientNetworkError(err) ||
          (err instanceof IntelbrasApiError &&
            isRetryableHttpStatus(err.httpStatus)),
      }
    );
  }

  async testConnection(): Promise<{ ok: true }> {
    await this.ensureJwt(true);
    await this.getPath("/v2/plants?limit=20&page=1");
    return { ok: true };
  }

  async listPlants(): Promise<PlantRef[]> {
    const all: PlantRef[] = [];
    const limit = 50;
    let page = 1;

    while (true) {
      const res = await this.getPath<{
        rows?: IntelbrasPlantRaw[];
        plants?: IntelbrasPlantRaw[];
        total_pages?: number;
        total_rows?: number;
      }>(`/v2/plants?limit=${limit}&page=${page}`);

      const list = extractArray<IntelbrasPlantRaw>(res, [
        "rows",
        "plants",
        "data",
        "items",
      ]);
      for (const item of list) {
        const mapped = mapIntelbrasPlantToPlantRef(item);
        if (mapped.providerPlantId) all.push(mapped);
      }

      const totalPages = res.total_pages ?? 1;
      if (page >= totalPages || list.length < limit) {
        break;
      }
      page += 1;
    }

    return all;
  }

  async listDevices(plants: PlantRef[]): Promise<IntelbrasMappedDevice[]> {
    const out: IntelbrasMappedDevice[] = [];
    for (const p of plants) {
      try {
        const res = await this.getPath<unknown>(
          `/v2/plants/${encodeURIComponent(p.providerPlantId)}/inverters?limit=50&page=1`
        );
        const list = extractArray<IntelbrasInverterRaw>(res, [
          "rows",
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

    return collectWithIsolation(plants, 4, async (p) => {
      const pid = encodeURIComponent(p.providerPlantId);
      const [detail, pacRecords] = await Promise.all([
        this.getPath<unknown>(`/v2/plants/${pid}`),
        this.getPath<unknown>(
          `/v2/plants/${pid}/records?period=day&key=pac&start_date=${today}&end_date=${today}`
        ).catch(() => ({})),
      ]);
      return mapIntelbrasReading(p.providerPlantId, detail, pacRecords, now);
    });
  }

  async fetchDailyEnergy(
    plants: PlantRef[],
    day: string
  ): Promise<NormalizedDailyEnergy[]> {
    return collectWithIsolation(plants, 4, async (p) => {
      const pid = encodeURIComponent(p.providerPlantId);
      const records = await this.getPath<unknown>(
        `/v2/plants/${pid}/records?period=day&key=energy_today&start_date=${encodeURIComponent(
          day
        )}&end_date=${encodeURIComponent(day)}`
      );
      return mapIntelbrasDailyEnergy(p.providerPlantId, day, records);
    });
  }
}
