import type { FetchLike, ProviderAdapter } from "../domain/adapter.js";
import type {
  NormalizedDailyEnergy,
  NormalizedReading,
  PlantRef,
} from "../domain/types.js";
import { explainHuaweiError } from "./errors.js";
import {
  mapHuaweiDailyKpiToEnergy,
  mapHuaweiDevice,
  mapHuaweiRealKpiToReading,
  mapHuaweiStationToPlantRef,
  type HuaweiDailyKpiItem,
  type HuaweiDeviceRaw,
  type HuaweiDeviceRealKpiItem,
  type HuaweiMappedDevice,
  type HuaweiStationRaw,
  type HuaweiStationRealKpiItem,
} from "./huawei.map.js";
import {
  fetchWithTimeout,
  isRetryableHttpStatus,
  isTransientNetworkError,
  PerEndpointQueue,
  withRateLimitBackoff,
  type SleepFn,
} from "./rate-limiter.js";

const HUAWEI_FAIL_RELOGIN = 305; // USER_MUST_RELOGIN
const HUAWEI_FAIL_RATE_LIMIT = 407; // ACCESS_FREQUENCY_IS_TOO_HIGH
const HUAWEI_MAX_STATIONS_PER_CALL = 100;

export interface HuaweiCredentials {
  userName: string;
  systemCode: string;
}

export interface HuaweiAdapterOptions {
  /** Base URL ending with /thirdData/ (e.g. https://la5.fusionsolar.huawei.com/thirdData/) */
  baseUrl: string;
  credentials: HuaweiCredentials;
  fetch?: FetchLike;
  minIntervalMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  sleep?: SleepFn;
  now?: () => Date;
  /** Preloaded device catalog from Postgres so fetchReadings skips rate-limited getDevList calls */
  cachedDevices?: HuaweiDeviceRaw[];
  /** Previously persisted xsrf-token to avoid re-logging in on every 5-min run */
  cachedSession?: { xsrfToken: string } | null;
  onSessionUpdate?: (session: { xsrfToken: string } | null) => void;
  onTelemetryWarning?: (message: string) => void;
}

export class HuaweiApiError extends Error {
  constructor(
    message: string,
    public readonly failCode?: number,
    public readonly httpStatus?: number
  ) {
    super(message);
    this.name = "HuaweiApiError";
  }
}

interface HuaweiEnvelope<T> {
  success?: boolean;
  failCode?: number;
  message?: string;
  data?: T;
}

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/thirdData")) {
    return `${trimmed}/`;
  }
  return `${trimmed}/thirdData/`;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export class HuaweiAdapter implements ProviderAdapter {
  readonly provider = "huawei" as const;

  private readonly baseUrl: string;
  private readonly credentials: HuaweiCredentials;
  private readonly fetchImpl: FetchLike;
  private readonly queue: PerEndpointQueue;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly sleep?: SleepFn;
  private readonly now: () => Date;

  private xsrfToken: string | null = null;
  private loginInFlight: Promise<string> | null = null;
  private cachedDevices: HuaweiDeviceRaw[] | null = null;
  private readonly onSessionUpdate?: (session: { xsrfToken: string } | null) => void;
  private readonly onTelemetryWarning?: (message: string) => void;

  constructor(options: HuaweiAdapterOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.credentials = options.credentials;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.maxRetries = options.maxRetries ?? 3;
    this.baseBackoffMs = options.baseBackoffMs ?? 2000;
    this.sleep = options.sleep;
    this.now = options.now ?? (() => new Date());
    this.xsrfToken = options.cachedSession?.xsrfToken ?? null;
    this.cachedDevices =
      options.cachedDevices && options.cachedDevices.length > 0
        ? options.cachedDevices
        : null;
    this.onSessionUpdate = options.onSessionUpdate;
    this.onTelemetryWarning = options.onTelemetryWarning;
    this.queue = new PerEndpointQueue({
      minIntervalMs: options.minIntervalMs ?? 1500,
      sleep: options.sleep,
      now: () => this.now().getTime(),
    });
  }

  /**
   * Authenticates with FusionSolar Northbound API and caches `xsrf-token`.
   * Reuses the single allowed session and coalesces concurrent login calls.
   */
  async login(force = false): Promise<string> {
    if (!force && this.xsrfToken) {
      return this.xsrfToken;
    }
    if (this.loginInFlight) {
      return this.loginInFlight;
    }

    this.loginInFlight = this.queue
      .schedule("login", async () => {
        const res = await fetchWithTimeout(
          this.fetchImpl,
          `${this.baseUrl}login`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              userName: this.credentials.userName,
              systemCode: this.credentials.systemCode,
            }),
          }
        );

        const body = (await res.json().catch(() => ({}))) as HuaweiEnvelope<unknown>;
        const token =
          res.headers.get("xsrf-token") ?? res.headers.get("XSRF-TOKEN");

        if (!res.ok || body.success === false || !token) {
          throw new HuaweiApiError(
            explainHuaweiError({
              endpoint: "login",
              httpStatus: res.status,
              failCode: body.failCode,
              rawMessage: body.message,
            }),
            body.failCode,
            res.status
          );
        }

        this.xsrfToken = token;
        this.onSessionUpdate?.({ xsrfToken: token });
        return token;
      })
      .finally(() => {
        this.loginInFlight = null;
      });

    return this.loginInFlight;
  }

  async testConnection(): Promise<{ ok: true }> {
    await this.login(true);
    return { ok: true };
  }

  private async postEndpoint<T>(
    endpoint: string,
    payload: Record<string, unknown>,
    maxRetriesOverride?: number
  ): Promise<T> {
    return withRateLimitBackoff(
      async () => {
        let token = await this.login(false);

        const execute = async (authToken: string) =>
          this.queue.schedule(endpoint, async () => {
            const res = await fetchWithTimeout(
              this.fetchImpl,
              `${this.baseUrl}${endpoint}`,
              {
                method: "POST",
                headers: {
                  "content-type": "application/json",
                  "xsrf-token": authToken,
                },
                body: JSON.stringify(payload),
              }
            );

            const body = (await res.json().catch(() => ({}))) as HuaweiEnvelope<T>;
            return { res, body };
          });

        let { res, body } = await execute(token);

        // Session expired (failCode 305) -> re-login once and retry
        if (body.failCode === HUAWEI_FAIL_RELOGIN) {
          this.xsrfToken = null;
          token = await this.login(true);
          ({ res, body } = await execute(token));
        }

        if (res.status === 429 || body.failCode === HUAWEI_FAIL_RATE_LIMIT) {
          throw new HuaweiApiError(
            explainHuaweiError({
              endpoint,
              httpStatus: res.status,
              failCode: body.failCode ?? HUAWEI_FAIL_RATE_LIMIT,
              rawMessage: body.message,
            }),
            body.failCode ?? HUAWEI_FAIL_RATE_LIMIT,
            res.status
          );
        }

        if (!res.ok || body.success === false) {
          throw new HuaweiApiError(
            explainHuaweiError({
              endpoint,
              httpStatus: res.status,
              failCode: body.failCode,
              rawMessage: body.message,
            }),
            body.failCode,
            res.status
          );
        }

        return body.data as T;
      },
      {
        maxRetries: maxRetriesOverride ?? this.maxRetries,
        baseDelayMs: this.baseBackoffMs,
        sleep: this.sleep,
        shouldRetry: (err) =>
          isTransientNetworkError(err) ||
          (err instanceof HuaweiApiError &&
            (err.failCode === HUAWEI_FAIL_RATE_LIMIT ||
              isRetryableHttpStatus(err.httpStatus))),
      }
    );
  }

  async listPlants(): Promise<PlantRef[]> {
    const all: PlantRef[] = [];
    let pageNo = 1;
    const pageSize = 100;

    while (true) {
      const data = await this.postEndpoint<
        | { list?: HuaweiStationRaw[]; pageCount?: number; total?: number }
        | HuaweiStationRaw[]
      >("stations", { pageNo, pageSize });

      const list = Array.isArray(data) ? data : (data?.list ?? []);
      for (const item of list) {
        all.push(mapHuaweiStationToPlantRef(item));
      }

      const pageCount = Array.isArray(data) ? 1 : (data?.pageCount ?? 1);
      if (pageNo >= pageCount || list.length === 0) {
        break;
      }
      pageNo += 1;
    }

    return all;
  }

  async listDevices(plants: PlantRef[]): Promise<HuaweiMappedDevice[]> {
    if (plants.length === 0) return [];
    const out: HuaweiMappedDevice[] = [];
    const rawDevices: HuaweiDeviceRaw[] = [];
    const batches = chunkArray(plants, HUAWEI_MAX_STATIONS_PER_CALL);

    for (const batch of batches) {
      const stationCodes = batch.map((p) => p.providerPlantId).join(",");
      const devices = await this.postEndpoint<HuaweiDeviceRaw[]>(
        "getDevList",
        { stationCodes }
      );
      for (const dev of devices ?? []) {
        rawDevices.push(dev);
        out.push(mapHuaweiDevice(dev));
      }
    }
    this.cachedDevices = rawDevices;
    return out;
  }

  async fetchReadings(plants: PlantRef[]): Promise<NormalizedReading[]> {
    if (plants.length === 0) return [];

    const results: NormalizedReading[] = [];
    const batches = chunkArray(plants, HUAWEI_MAX_STATIONS_PER_CALL);
    const telemetryDevTypes = new Set([1, 38, 39, 47]);

    for (const batch of batches) {
      const stationCodes = batch.map((p) => p.providerPlantId).join(",");
      const stationKpis = await this.postEndpoint<HuaweiStationRealKpiItem[]>(
        "getStationRealKpi",
        { stationCodes }
      );

      // Enrich with real-time inverter/battery/meter telemetry via getDevList (cached if already synced) + getDevRealKpi
      const devKpisByStation = new Map<
        string,
        Array<{ devTypeId: number; kpi: HuaweiDeviceRealKpiItem }>
      >();

      try {
        let devices = this.cachedDevices;
        if (devices === null || devices.length === 0) {
          devices = await this.postEndpoint<HuaweiDeviceRaw[]>(
            "getDevList",
            { stationCodes }
          );
          this.cachedDevices = devices ?? [];
        }
        const batchSet = new Set(batch.map((p) => p.providerPlantId));
        const devMetaById = new Map<string, HuaweiDeviceRaw>();
        const idsByType = new Map<number, string[]>();

        for (const dev of devices ?? []) {
          if (!batchSet.has(dev.stationCode)) continue;
          if (!telemetryDevTypes.has(dev.devTypeId)) continue;
          const idStr = String(dev.id);
          devMetaById.set(idStr, dev);
          const list = idsByType.get(dev.devTypeId) ?? [];
          list.push(idStr);
          idsByType.set(dev.devTypeId, list);
        }

        for (const [devTypeId, allIds] of idsByType.entries()) {
          for (const idBatch of chunkArray(allIds, HUAWEI_MAX_STATIONS_PER_CALL)) {
            try {
              const devKpis = await this.postEndpoint<HuaweiDeviceRealKpiItem[]>(
                "getDevRealKpi",
                { devIds: idBatch.join(","), devTypeId }
              );
              for (const kpi of devKpis ?? []) {
                const meta = devMetaById.get(String(kpi.devId));
                if (!meta) continue;
                const arr = devKpisByStation.get(meta.stationCode) ?? [];
                arr.push({ devTypeId, kpi });
                devKpisByStation.set(meta.stationCode, arr);
              }
            } catch (kpiErr) {
              this.onTelemetryWarning?.(
                `getDevRealKpi(devTypeId=${devTypeId}): ${
                  kpiErr instanceof Error ? kpiErr.message : String(kpiErr)
                }`
              );
            }
          }
        }
      } catch (devErr) {
        this.onTelemetryWarning?.(
          `fetchReadings devices: ${
            devErr instanceof Error ? devErr.message : String(devErr)
          }`
        );
      }

      const ts = this.now();
      for (const item of stationKpis ?? []) {
        results.push(
          mapHuaweiRealKpiToReading(
            item,
            ts,
            devKpisByStation.get(item.stationCode) ?? []
          )
        );
      }
    }

    return results;
  }

  async fetchDailyEnergy(
    plants: PlantRef[],
    day: string
  ): Promise<NormalizedDailyEnergy[]> {
    if (plants.length === 0) return [];

    // Midnight UTC for YYYY-MM-DD (Huawei expects epoch ms in collectTime)
    const collectTime = Date.parse(`${day}T00:00:00.000Z`);
    const results: NormalizedDailyEnergy[] = [];
    const batches = chunkArray(plants, HUAWEI_MAX_STATIONS_PER_CALL);

    for (const batch of batches) {
      const stationCodes = batch.map((p) => p.providerPlantId).join(",");
      const data = await this.postEndpoint<HuaweiDailyKpiItem[]>(
        "getKpiStationDay",
        { stationCodes, collectTime },
        1
      );

      for (const item of data ?? []) {
        results.push(mapHuaweiDailyKpiToEnergy(item, day));
      }
    }

    return results;
  }
}
