import type { Pool } from "pg";
import { batteryTelemetryPresent } from "../domain/plant-capabilities.js";
import type { FetchLike } from "../domain/adapter.js";
import type { PartialAlertRuleParams } from "../domain/alerts/params.js";
import {
  evaluateRegional,
  type RegionalPlantSnapshot,
} from "../domain/alerts/regional.js";
import { evaluateAlerts, evaluateCommunicationAlert } from "../domain/alerts/rules.js";
import { resolveAlertDeliveryPolicy } from "../domain/alerts/policy.js";
import {
  evaluateInverterStrings,
  type MpptConfigMap,
  type SiblingInverterSnapshot,
} from "../domain/diagnostics/string-health.js";
import type {
  AlertOpenAction,
  AlertResolveAction,
  MpptReading,
  NormalizedDailyEnergy,
  NormalizedInverterReading,
  NormalizedReading,
  OpenAlert,
  PlantContext,
  PlantKind,
  PlantRef,
  ProviderKind,
} from "../domain/types.js";
import { extractFoxEssInverterReadingsFromRaw } from "../providers/foxess.map.js";
import {
  extractHuaweiInverterReadingsFromRaw,
  type HuaweiDeviceRaw,
} from "../providers/huawei.map.js";
import { extractIntelbrasEnergyTodayFromRaw } from "../providers/intelbras.map.js";
import { dispatchAlertNotifications } from "./notify.js";
import {
  createProviderAdapter,
  type ProviderAccountRecord,
} from "./provider-factory.js";
import { decryptCredentialPayload, encryptCredentialPayload } from "./secrets.js";
import { runWithConcurrency } from "../providers/rate-limiter.js";
import { inspectReadingCoverage, minimumCadenceMs, shouldCollectAccount } from "./collection-policy.js";

const DEVICE_SYNC_INTERVAL_MS = 6 * 60 * 60_000;
const HUAWEI_DAILY_INTERVAL_MS = 30 * 60_000;
const FRONIUS_DAILY_INTERVAL_MS = 15 * 60_000;
const FRONIUS_INVERTER_INTERVAL_MS = 15 * 60_000;
const PROGRESSIVE_BATCH_SIZE = 12;
const FOXESS_DAILY_INTERVAL_MS = 30 * 60_000;
const UNNEST_CHUNK_SIZE = 300;

export interface AccountTiming {
  accountId: string;
  provider: string;
  durationMs: number;
  readings: number;
  status: "ok" | "skipped" | "error";
}

export interface CollectSummary {
  durationMs: number;
  accountsProcessed: number;
  accountsSkippedByCadence: number;
  accountsFailed: number;
  readingsUpserted: number;
  inverterReadingsUpserted: number;
  dailyUpserted: number;
  alertsOpened: number;
  alertsResolved: number;
  errors: Array<{ accountId: string; message: string }>;
  accountTimings: AccountTiming[];
  phaseTimings?: { acquisitionMs: number; watchdogMs: number };
  watchdogNotificationFailures?: number;
}

interface PlantDbRow {
  id: string;
  tenant_id: string;
  provider_account_id: string;
  provider_plant_id: string;
  name: string;
  kind: PlantKind;
  has_battery: boolean;
  city: string | null;
  timezone: string;
  created_at: Date;
}

interface AccountDbRow extends ProviderAccountRecord {
  encrypted_payload: string | null;
  encrypted_session: string | null;
  session_updated_at: Date | null;
  last_ok_at: Date | null;
}

interface AccountCollectOutcome {
  timing: AccountTiming;
  readingsUpserted: number;
  inverterReadingsUpserted: number;
  dailyUpserted: number;
  alertsOpened: number;
  alertsResolved: number;
  error?: { accountId: string; message: string };
}

function formatDayInTimezone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

function getHourInTimezone(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const hourStr = parts.find((p) => p.type === "hour")?.value ?? "12";
  const parsed = Number(hourStr);
  return Number.isFinite(parsed) ? parsed % 24 : 12;
}

function extractHuaweiDayPowerKwh(raw: unknown): number | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as {
    station?: { dataItemMap?: Record<string, unknown> };
    dataItemMap?: Record<string, unknown>;
  };
  const dmap = rec.station?.dataItemMap ?? rec.dataItemMap;
  if (!dmap || dmap.day_power === undefined || dmap.day_power === null) {
    return null;
  }
  const n = Number(dmap.day_power);
  return Number.isFinite(n) ? n : null;
}

async function bulkUpsertDevices(
  db: Pool,
  devices: Array<{
    plantId: string;
    providerDeviceId: string;
    kind: "inverter" | "battery" | "meter" | "other";
    model: string | null;
    serial: string | null;
    devTypeId?: number | null;
  }>
): Promise<void> {
  if (devices.length === 0) return;

  const dedup = new Map<string, (typeof devices)[number]>();
  for (const d of devices) {
    dedup.set(`${d.plantId}::${d.providerDeviceId}`, d);
  }
  const rows = [...dedup.values()];

  for (let i = 0; i < rows.length; i += UNNEST_CHUNK_SIZE) {
    const slice = rows.slice(i, i + UNNEST_CHUNK_SIZE);
    await db.query(
      `INSERT INTO monitor.devices (plant_id, provider_device_id, kind, model, serial, dev_type_id)
       SELECT * FROM unnest(
         $1::uuid[],
         $2::text[],
         $3::text[],
         $4::text[],
         $5::text[],
         $6::integer[]
       )
       ON CONFLICT (plant_id, provider_device_id) DO UPDATE SET
         kind = EXCLUDED.kind,
         model = COALESCE(EXCLUDED.model, monitor.devices.model),
         serial = COALESCE(EXCLUDED.serial, monitor.devices.serial),
         dev_type_id = COALESCE(EXCLUDED.dev_type_id, monitor.devices.dev_type_id)`,
      [
        slice.map((x) => x.plantId),
        slice.map((x) => x.providerDeviceId),
        slice.map((x) => x.kind),
        slice.map((x) => x.model),
        slice.map((x) => x.serial),
        slice.map((x) => x.devTypeId ?? null),
      ]
    );
  }
}

async function bulkUpsertReadings(
  db: Pool,
  rows: Array<{ plantId: string; reading: NormalizedReading }>
): Promise<number> {
  if (rows.length === 0) return 0;

  const dedup = new Map<
    string,
    { plantId: string; tsIso: string; reading: NormalizedReading }
  >();
  for (const row of rows) {
    const tsIso = row.reading.ts.toISOString();
    dedup.set(`${row.plantId}::${tsIso}`, {
      plantId: row.plantId,
      tsIso,
      reading: row.reading,
    });
  }

  const dedupRows = [...dedup.values()];
  let upserted = 0;

  for (let i = 0; i < dedupRows.length; i += UNNEST_CHUNK_SIZE) {
    const slice = dedupRows.slice(i, i + UNNEST_CHUNK_SIZE);
    await db.query(
      `INSERT INTO monitor.readings
         (plant_id, ts, pv_w, load_w, grid_w, battery_w, battery_soc, grid_voltage_v, grid_status, work_mode, raw)
       SELECT * FROM unnest(
         $1::uuid[],
         $2::timestamptz[],
         $3::numeric[],
         $4::numeric[],
         $5::numeric[],
         $6::numeric[],
         $7::numeric[],
         $8::numeric[],
         $9::text[],
         $10::text[],
         $11::jsonb[]
       )
       ON CONFLICT (plant_id, ts) DO UPDATE SET
         pv_w = EXCLUDED.pv_w,
         load_w = EXCLUDED.load_w,
         grid_w = EXCLUDED.grid_w,
         battery_w = EXCLUDED.battery_w,
         battery_soc = EXCLUDED.battery_soc,
         grid_voltage_v = EXCLUDED.grid_voltage_v,
         grid_status = EXCLUDED.grid_status,
         work_mode = EXCLUDED.work_mode,
         raw = EXCLUDED.raw`,
      [
        slice.map((x) => x.plantId),
        slice.map((x) => x.tsIso),
        slice.map((x) => x.reading.pvW),
        slice.map((x) => x.reading.loadW),
        slice.map((x) => x.reading.gridW),
        slice.map((x) => x.reading.batteryW),
        slice.map((x) => x.reading.batterySoc),
        slice.map((x) => x.reading.gridVoltageV),
        slice.map((x) => x.reading.gridStatus),
        slice.map((x) => x.reading.workMode),
        slice.map((x) => JSON.stringify(x.reading.raw ?? {})),
      ]
    );
    upserted += slice.length;
  }

  return upserted;
}

async function bulkUpsertDailyEnergy(
  db: Pool,
  rows: Array<{ plantId: string; item: NormalizedDailyEnergy }>
): Promise<number> {
  if (rows.length === 0) return 0;

  const dedup = new Map<
    string,
    { plantId: string; item: NormalizedDailyEnergy }
  >();
  for (const row of rows) {
    const key = `${row.plantId}::${row.item.day}`;
    const prev = dedup.get(key);
    if (!prev) {
      dedup.set(key, row);
    } else {
      dedup.set(key, {
        plantId: row.plantId,
        item: {
          ...prev.item,
          generatedKwh:
            row.item.generatedKwh !== null &&
            (row.item.generatedKwh > 0 || (prev.item.generatedKwh ?? 0) === 0)
              ? row.item.generatedKwh
              : prev.item.generatedKwh,
          consumedKwh: row.item.consumedKwh ?? prev.item.consumedKwh,
          exportedKwh: row.item.exportedKwh ?? prev.item.exportedKwh,
          importedKwh: row.item.importedKwh ?? prev.item.importedKwh,
        },
      });
    }
  }

  const dedupRows = [...dedup.values()];
  let upserted = 0;

  for (let i = 0; i < dedupRows.length; i += UNNEST_CHUNK_SIZE) {
    const slice = dedupRows.slice(i, i + UNNEST_CHUNK_SIZE);
    await db.query(
      `INSERT INTO monitor.energy_daily
         (plant_id, day, generated_kwh, consumed_kwh, exported_kwh, imported_kwh)
       SELECT * FROM unnest(
         $1::uuid[],
         $2::date[],
         $3::numeric[],
         $4::numeric[],
         $5::numeric[],
         $6::numeric[]
       )
       ON CONFLICT (plant_id, day) DO UPDATE SET
         generated_kwh = COALESCE(EXCLUDED.generated_kwh, monitor.energy_daily.generated_kwh),
         consumed_kwh = COALESCE(EXCLUDED.consumed_kwh, monitor.energy_daily.consumed_kwh),
         exported_kwh = COALESCE(EXCLUDED.exported_kwh, monitor.energy_daily.exported_kwh),
         imported_kwh = COALESCE(EXCLUDED.imported_kwh, monitor.energy_daily.imported_kwh)`,
      [
        slice.map((x) => x.plantId),
        slice.map((x) => x.item.day),
        slice.map((x) => x.item.generatedKwh),
        slice.map((x) => x.item.consumedKwh),
        slice.map((x) => x.item.exportedKwh),
        slice.map((x) => x.item.importedKwh),
      ]
    );
    upserted += slice.length;
  }

  return upserted;
}

async function bulkUpsertInverterReadings(
  db: Pool,
  rows: Array<{
    deviceId: string;
    plantId: string;
    tsIso: string;
    ir: NormalizedInverterReading;
  }>
): Promise<number> {
  if (rows.length === 0) return 0;

  let upserted = 0;
  for (let i = 0; i < rows.length; i += UNNEST_CHUNK_SIZE) {
    const slice = rows.slice(i, i + UNNEST_CHUNK_SIZE);
    await db.query(
      `INSERT INTO monitor.inverter_readings
         (device_id, plant_id, ts, ac_power_w, dc_power_w, temperature_c, efficiency_pct, grid_voltage_v, mppts, raw)
       SELECT * FROM unnest(
         $1::uuid[],
         $2::uuid[],
         $3::timestamptz[],
         $4::numeric[],
         $5::numeric[],
         $6::numeric[],
         $7::numeric[],
         $8::numeric[],
         $9::jsonb[],
         $10::jsonb[]
       )
       ON CONFLICT (device_id, ts) DO UPDATE SET
         ac_power_w = EXCLUDED.ac_power_w,
         dc_power_w = EXCLUDED.dc_power_w,
         temperature_c = EXCLUDED.temperature_c,
         efficiency_pct = EXCLUDED.efficiency_pct,
         grid_voltage_v = EXCLUDED.grid_voltage_v,
         mppts = EXCLUDED.mppts,
         raw = EXCLUDED.raw`,
      [
        slice.map((x) => x.deviceId),
        slice.map((x) => x.plantId),
        slice.map((x) => x.tsIso),
        slice.map((x) => x.ir.acPowerW),
        slice.map((x) => x.ir.dcPowerW),
        slice.map((x) => x.ir.temperatureC),
        slice.map((x) => x.ir.efficiencyPct),
        slice.map((x) => x.ir.gridVoltageV),
        slice.map((x) => JSON.stringify(x.ir.mppts)),
        slice.map((x) => JSON.stringify(x.ir.raw ?? {})),
      ]
    );
    upserted += slice.length;
  }

  return upserted;
}

async function collectAccount(options: {
  db: Pool;
  acc: AccountDbRow;
  tenantParams: PartialAlertRuleParams;
  alertPolicy: ReturnType<typeof resolveAlertDeliveryPolicy>;
  now: Date;
  explicitNow: boolean;
  force: boolean;
  fetchImpl?: FetchLike;
}): Promise<AccountCollectOutcome> {
  const { db, acc, tenantParams, alertPolicy, now, explicitNow, force, fetchImpl } = options;
  const startedMs = Date.now();

  let readingsUpserted = 0;
  let inverterReadingsUpserted = 0;
  let dailyUpserted = 0;
  let alertsOpened = 0;
  let alertsResolved = 0;

  try {
    if (!acc.encrypted_payload) {
      throw new Error("Missing encrypted credentials for provider account.");
    }

    const decrypted = decryptCredentialPayload(acc.encrypted_payload);
    let cachedSession: Record<string, unknown> | null = null;
    if (acc.encrypted_session) {
      try {
        cachedSession = decryptCredentialPayload(acc.encrypted_session);
      } catch {
        cachedSession = null;
      }
    }
    let updatedSession: Record<string, unknown> | null | undefined = undefined;
    const telemetryWarnings: string[] = [];

    const [plantsRes, metaRes, preloadedHuaweiDevsRes] = await Promise.all([
      db.query<PlantDbRow>(
        `SELECT id, tenant_id, provider_account_id, provider_plant_id, name, kind, has_battery, city, timezone, created_at
         FROM monitor.plants
         WHERE provider_account_id = $1 AND active = true`,
        [acc.id]
      ),
      db.query<{
        device_count: number;
        last_device_sync_at: Date | null;
        last_daily_ok_at: Date | null;
        last_collect_at: Date | null;
        last_inverter_attempt_at: Date | null;
      }>(
        `SELECT
           (SELECT count(*)::int
            FROM monitor.devices d
            JOIN monitor.plants p ON p.id = d.plant_id
            WHERE p.provider_account_id = $1) AS device_count,
           (SELECT max(ts)
            FROM monitor.integration_logs
            WHERE provider_account_id = $1 AND endpoint = 'listDevices' AND ok = true) AS last_device_sync_at,
           (SELECT max(ts)
            FROM monitor.integration_logs
            WHERE provider_account_id = $1 AND endpoint = 'fetchDailyEnergy' AND ok = true) AS last_daily_ok_at,
           (SELECT max(ts)
            FROM monitor.integration_logs
            WHERE provider_account_id = $1 AND endpoint IN ('collect','collect-start')) AS last_collect_at,
           (SELECT max(ts) FROM monitor.integration_logs
            WHERE provider_account_id = $1 AND endpoint = 'fetchInverterReadings') AS last_inverter_attempt_at`,
        [acc.id]
      ),
      acc.provider === "huawei"
        ? db.query<{
            provider_device_id: string;
            provider_plant_id: string;
            dev_type_id: number | null;
            model: string | null;
            serial: string | null;
          }>(
            `SELECT d.provider_device_id, p.provider_plant_id, d.dev_type_id, d.model, d.serial
             FROM monitor.devices d
             JOIN monitor.plants p ON p.id = d.plant_id
             WHERE p.provider_account_id = $1 AND p.active = true AND d.dev_type_id IS NOT NULL`,
            [acc.id]
          )
        : Promise.resolve({ rows: [] }),
    ]);

    if (plantsRes.rows.length === 0) {
      return {
        timing: {
          accountId: acc.id,
          provider: acc.provider,
          durationMs: Date.now() - startedMs,
          readings: 0,
          status: "ok",
        },
        readingsUpserted: 0,
        inverterReadingsUpserted: 0,
        dailyUpserted: 0,
        alertsOpened: 0,
        alertsResolved: 0,
      };
    }

    // Respect API budgets after both success and failed attempts.
    if (!shouldCollectAccount({
      provider: acc.provider as ProviderKind,
      plantCount: plantsRes.rows.length,
      now,
      lastAttempt: metaRes.rows[0]?.last_collect_at ?? null,
      lastOk: acc.last_ok_at,
      status: acc.status,
      force,
    })) {
      return {
        timing: { accountId: acc.id, provider: acc.provider, durationMs: Date.now() - startedMs, readings: 0, status: "skipped" },
        readingsUpserted: 0, inverterReadingsUpserted: 0, dailyUpserted: 0, alertsOpened: 0, alertsResolved: 0,
      };
    }

    // Persist start before the first provider call; a crash still consumes its quota slot.
    await db.query(
      `INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, message)
       VALUES ($1, 'collect-start', true, 'Collection attempt started')`, [acc.id]
    );

    const preloadedHuaweiDevices: HuaweiDeviceRaw[] =
      preloadedHuaweiDevsRes.rows
        .filter((d) => d.dev_type_id !== null)
        .map((d) => ({
          id: d.provider_device_id,
          stationCode: d.provider_plant_id,
          devTypeId: d.dev_type_id!,
          model: d.model,
          esnCode: d.serial,
        }));

    const adapter = createProviderAdapter(
      { provider: acc.provider as ProviderKind, base_url: acc.base_url },
      decrypted,
      fetchImpl,
      {
        huaweiDevices:
          preloadedHuaweiDevices.length > 0 ? preloadedHuaweiDevices : undefined,
        sessionCache: cachedSession,
        onSessionUpdate: (s) => {
          updatedSession = s;
        },
        onTelemetryWarning: (msg) => {
          telemetryWarnings.push(msg);
        },
      }
    );

    const plantRefs: PlantRef[] = plantsRes.rows.map((p) => ({
      providerPlantId: p.provider_plant_id,
      name: p.name,
      kind: p.kind,
      hasBattery: p.has_battery,
      city: p.city,
      timezone: p.timezone,
    }));
    const plantByProviderId = new Map(
      plantsRes.rows.map((p) => [p.provider_plant_id, p])
    );

    const meta = metaRes.rows[0];
    const lastDeviceSyncMs = meta?.last_device_sync_at
      ? new Date(meta.last_device_sync_at).getTime()
      : 0;
    const shouldSyncDevices =
      force ||
      (meta?.device_count ?? 0) === 0 ||
      lastDeviceSyncMs === 0 ||
      now.getTime() - lastDeviceSyncMs > DEVICE_SYNC_INTERVAL_MS;

    // 0. Sync devices only when needed (every 6h, 0 devices, or force=true)
    if (
      shouldSyncDevices &&
      "listDevices" in adapter &&
      typeof (adapter as { listDevices?: unknown }).listDevices === "function"
    ) {
      try {
        const devices = await (
          adapter as {
            listDevices: (
              p: PlantRef[]
            ) => Promise<
              Array<{
                providerPlantId: string;
                providerDeviceId: string;
                kind: "inverter" | "battery" | "meter" | "other";
                model: string | null;
                serial: string | null;
              }>
            >;
          }
        ).listDevices(plantRefs);

        const mappedDevices: Array<{
          plantId: string;
          providerDeviceId: string;
          kind: "inverter" | "battery" | "meter" | "other";
          model: string | null;
          serial: string | null;
          devTypeId?: number | null;
        }> = [];
        const hybridPlantIds = new Set<string>();
        const meterPlantIds = new Set<string>();

        for (const d of devices) {
          const plantRow = plantByProviderId.get(d.providerPlantId);
          if (!plantRow) continue;
          const devTypeId =
            "devTypeId" in d && typeof (d as { devTypeId?: unknown }).devTypeId === "number"
              ? (d as { devTypeId: number }).devTypeId
              : null;
          mappedDevices.push({
            plantId: plantRow.id,
            providerDeviceId: d.providerDeviceId,
            kind: d.kind,
            model: d.model,
            serial: d.serial,
            devTypeId,
          });
          if (d.kind === "battery") {
            hybridPlantIds.add(plantRow.id);
            plantRow.has_battery = true;
            plantRow.kind = "hybrid";
          }
          if (d.kind === "meter") meterPlantIds.add(plantRow.id);
        }

        await bulkUpsertDevices(db, mappedDevices);

        if (hybridPlantIds.size > 0) {
          await db.query(
            `UPDATE monitor.plants
             SET kind = 'hybrid', has_battery = true,
                 system_type = CASE WHEN system_type = 'on_grid' THEN 'hybrid' ELSE system_type END
             WHERE id = ANY($1::uuid[]) AND (kind <> 'hybrid' OR has_battery = false OR system_type = 'on_grid')`,
            [[...hybridPlantIds]]
          );
        }

        if (meterPlantIds.size > 0) await db.query(
          "UPDATE monitor.plants SET has_meter = true WHERE id = ANY($1::uuid[]) AND has_meter IS NULL",
          [[...meterPlantIds]]
        );

        await db.query(
          `INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, http_status, message)
           VALUES ($1, 'listDevices', true, 200, $2)`,
          [acc.id, `Synced ${mappedDevices.length} devices`]
        );
      } catch {
        // Non-fatal: continue collecting readings
      }
    }

    // 1. Fetch and bulk-upsert real-time readings
    const plantProviderIds = plantRefs.map((p) => p.providerPlantId);
    const maxReadingAgeMs = Math.max(30 * 60_000, 2 * minimumCadenceMs(acc.provider as ProviderKind, plantRefs.length));
    // Publish Fronius readings in batches, while other requests are still in progress.
    // A failed batch is retried by the final bulk upsert; never discard the reading.
    const progressivelySaved = new Set<string>();
    let pendingWrites = Promise.resolve();
    let buffer: Array<{ plantId: string; reading: NormalizedReading }> = [];
    const flushProgressive = () => {
      if (!buffer.length) return;
      const batch = buffer;
      buffer = [];
      pendingWrites = pendingWrites.then(async () => {
        try {
          readingsUpserted += await bulkUpsertReadings(db, batch);
          for (const row of batch) progressivelySaved.add(`${row.plantId}::${row.reading.ts.toISOString()}`);
        } catch (err) {
          console.warn("[collector] progressive write deferred to final bulk upsert", err instanceof Error ? err.message : String(err));
        }
      });
    };
    let rawReadings: NormalizedReading[];
    try {
      rawReadings = await adapter.fetchReadings(plantRefs, acc.provider === "fronius" ? (r) => {
        const p = plantByProviderId.get(r.providerPlantId);
        if (!p || !inspectReadingCoverage([r], [r.providerPlantId], explicitNow ? now : new Date(), maxReadingAgeMs).valid.length) return;
        buffer.push({ plantId: p.id, reading: r });
        if (buffer.length >= PROGRESSIVE_BATCH_SIZE) flushProgressive();
      } : undefined);
    } finally {
      flushProgressive();
      await pendingWrites;
    }
    const coverage = inspectReadingCoverage(rawReadings, plantProviderIds,
      explicitNow ? now : new Date(), maxReadingAgeMs);
    const readings = coverage.valid;
    const telemetryBatteryPlants = new Set<string>();
    for (const r of readings) {
      const p = plantByProviderId.get(r.providerPlantId);
      if (p && !p.has_battery && batteryTelemetryPresent({ battery_soc: r.batterySoc, battery_w: r.batteryW })) {
        telemetryBatteryPlants.add(p.id);
        p.has_battery = true;
        p.kind = "hybrid";
      }
    }
    if (telemetryBatteryPlants.size > 0) await db.query(
      `UPDATE monitor.plants SET has_battery = true, kind = 'hybrid',
       system_type = CASE WHEN system_type = 'on_grid' THEN 'hybrid' ELSE system_type END
       WHERE id = ANY($1::uuid[])`, [[...telemetryBatteryPlants]]
    );
    const coverageError = coverage.missingCount > 0
      ? `Telemetria incompleta: ${coverage.freshCount}/${coverage.expectedCount} usinas com leitura recente (${coverage.rejectedCount} registros descartados).`
      : undefined;
    const readingRowsToUpsert: Array<{
      plantId: string;
      reading: NormalizedReading;
    }> = [];
    for (const r of readings) {
      const plantRow = plantByProviderId.get(r.providerPlantId);
      if (!plantRow) continue;
      readingRowsToUpsert.push({ plantId: plantRow.id, reading: r });
    }
    readingsUpserted += await bulkUpsertReadings(db, readingRowsToUpsert.filter((row) => !progressivelySaved.has(`${row.plantId}::${row.reading.ts.toISOString()}`)));

    // 2. Fetch and bulk-upsert today's daily energy
    const today = formatDayInTimezone(now, "America/Sao_Paulo");
    const dailyRowsToUpsert: Array<{
      plantId: string;
      item: NormalizedDailyEnergy;
    }> = [];

    if (acc.provider === "huawei" || acc.provider === "intelbras") {
      for (const r of readings) {
        const plantRow = plantByProviderId.get(r.providerPlantId);
        if (!plantRow) continue;
        const dayPowerKwh =
          acc.provider === "huawei"
            ? extractHuaweiDayPowerKwh(r.raw)
            : extractIntelbrasEnergyTodayFromRaw(r.raw);
        if (dayPowerKwh !== null && formatDayInTimezone(r.ts, plantRow.timezone) === formatDayInTimezone(now, plantRow.timezone)) {
          dailyRowsToUpsert.push({
            plantId: plantRow.id,
            item: {
              providerPlantId: r.providerPlantId,
              day: formatDayInTimezone(r.ts, plantRow.timezone),
              generatedKwh: dayPowerKwh,
              consumedKwh: null,
              exportedKwh: null,
              importedKwh: null,
              raw: r.raw,
            },
          });
        }
      }
    }

    const lastDailyOkMs = meta?.last_daily_ok_at
      ? new Date(meta.last_daily_ok_at).getTime()
      : 0;
    const dailyAgeMs = lastDailyOkMs === 0 ? Infinity : now.getTime() - lastDailyOkMs;
    const brtHourNow = getHourInTimezone(now, "America/Sao_Paulo");
    const isDaytime = brtHourNow >= 5 && brtHourNow <= 21;

    const shouldFetchDailyApi =
      force ||
      lastDailyOkMs === 0 ||
      (acc.provider === "huawei" && dailyAgeMs > HUAWEI_DAILY_INTERVAL_MS) ||
      (acc.provider === "fronius" && isDaytime && dailyAgeMs > FRONIUS_DAILY_INTERVAL_MS) ||
      (acc.provider === "foxess" && isDaytime && dailyAgeMs > FOXESS_DAILY_INTERVAL_MS) ||
      (acc.provider === "intelbras" && isDaytime && dailyAgeMs > FRONIUS_DAILY_INTERVAL_MS);

    if (shouldFetchDailyApi) {
      try {
        const dailyList = await adapter.fetchDailyEnergy(plantRefs, today);
        for (const d of dailyList) {
          const plantRow = plantByProviderId.get(d.providerPlantId);
          if (!plantRow) continue;
          dailyRowsToUpsert.push({ plantId: plantRow.id, item: d });
        }
        await db.query(
          `INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, http_status, message)
           VALUES ($1, 'fetchDailyEnergy', true, 200, $2)`,
          [acc.id, `Collected ${dailyList.length} daily totals`]
        );
      } catch (dailyErr) {
        await db.query(
          `INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, message)
           VALUES ($1, 'fetchDailyEnergy', false, $2)`,
          [
            acc.id,
            dailyErr instanceof Error ? dailyErr.message : String(dailyErr),
          ]
        );
      }
    }

    dailyUpserted = await bulkUpsertDailyEnergy(db, dailyRowsToUpsert);

    // 2.5 Fetch (Fronius) or extract zero-cost (Huawei, Fox ESS) per-inverter MPPT/string readings
    const brtHour = brtHourNow;
    const usesZeroCostInverterExtract =
      acc.provider === "huawei" || acc.provider === "foxess";
    const hasAdapterInverterFetch =
      !usesZeroCostInverterExtract &&
      "fetchInverterReadings" in adapter &&
      typeof (adapter as { fetchInverterReadings?: unknown })
        .fetchInverterReadings === "function";
    const lastInverterAttempt = meta?.last_inverter_attempt_at ? new Date(meta.last_inverter_attempt_at).getTime() : 0;
    const skipNightlyFroniusInverterFetch =
      acc.provider === "fronius" && !force && (brtHour < 5 || brtHour >= 20 ||
        now.getTime() - lastInverterAttempt < FRONIUS_INVERTER_INTERVAL_MS);

    const plantIds = plantsRes.rows.map((p) => p.id);

    // Bulk load inverter rows, recent readings, open alerts in parallel
    const [invRowsRes, recentBulkRes, openBulkRes] = await Promise.all([
      db.query<{
        id: string;
        plant_id: string;
        provider_plant_id: string;
        provider_device_id: string;
        model: string | null;
        serial: string | null;
      }>(
        `SELECT d.id, d.plant_id, p.provider_plant_id, d.provider_device_id, d.model, d.serial
         FROM monitor.devices d
         JOIN monitor.plants p ON p.id = d.plant_id
         WHERE d.plant_id = ANY($1::uuid[]) AND d.kind = 'inverter'`,
        [plantIds]
      ),
      db.query<{
        plant_id: string;
        ts: Date;
        pv_w: string | null;
        load_w: string | null;
        grid_w: string | null;
        battery_w: string | null;
        battery_soc: string | null;
        grid_voltage_v: string | null;
        grid_status: NormalizedReading["gridStatus"];
        work_mode: NormalizedReading["workMode"];
        raw: unknown;
      }>(
        `SELECT r.plant_id, r.ts, r.pv_w, r.load_w, r.grid_w, r.battery_w, r.battery_soc, r.grid_voltage_v, r.grid_status, r.work_mode, r.raw
         FROM unnest($1::uuid[]) AS ids(plant_id)
         CROSS JOIN LATERAL (
           SELECT * FROM monitor.readings
           WHERE plant_id = ids.plant_id AND ts >= now() - interval '7 days'
           ORDER BY ts DESC LIMIT 5
         ) r
         ORDER BY r.plant_id, r.ts DESC`,
        [plantIds]
      ),
      db.query<{
        id: string;
        plant_id: string;
        type: OpenAlert["type"];
        severity: OpenAlert["severity"];
        status: "aberto" | "reconhecido";
        opened_at: Date;
        data: Record<string, unknown>;
      }>(
        `SELECT id, plant_id, type, severity, status, opened_at, data
         FROM monitor.alerts
         WHERE plant_id = ANY($1::uuid[]) AND status <> 'resolvido'`,
        [plantIds]
      ),
    ]);

    if (
      invRowsRes.rows.length > 0 &&
      !skipNightlyFroniusInverterFetch &&
      (hasAdapterInverterFetch || usesZeroCostInverterExtract)
    ) {
      try {
        const devByKey = new Map(
          invRowsRes.rows.map((r) => [
            `${r.provider_plant_id}::${r.provider_device_id}`,
            r,
          ])
        );

        const invReadings: NormalizedInverterReading[] =
          hasAdapterInverterFetch
            ? await (
                adapter as {
                  fetchInverterReadings: (
                    invs: Array<{
                      providerPlantId: string;
                      providerDeviceId: string;
                    }>,
                    windowMinutes?: number
                  ) => Promise<NormalizedInverterReading[]>;
                }
              ).fetchInverterReadings(
                invRowsRes.rows.map((r) => ({
                  providerPlantId: r.provider_plant_id,
                  providerDeviceId: r.provider_device_id,
                })),
                force ? 120 : 30
              )
            : acc.provider === "foxess"
              ? readings.flatMap((r) =>
                  extractFoxEssInverterReadingsFromRaw(
                    r.providerPlantId,
                    r.ts,
                    r.raw
                  )
                )
              : readings.flatMap((r) =>
                  extractHuaweiInverterReadingsFromRaw(
                    r.providerPlantId,
                    r.ts,
                    r.raw
                  )
                );

        const dedupMap = new Map<
          string,
          {
            deviceId: string;
            plantId: string;
            tsIso: string;
            ir: NormalizedInverterReading;
          }
        >();
        for (const ir of invReadings) {
          const metaDev = devByKey.get(
            `${ir.providerPlantId}::${ir.providerDeviceId}`
          );
          if (!metaDev) continue;
          const tsIso = ir.ts.toISOString();
          dedupMap.set(`${metaDev.id}::${tsIso}`, {
            deviceId: metaDev.id,
            plantId: metaDev.plant_id,
            tsIso,
            ir,
          });
        }

        inverterReadingsUpserted = await bulkUpsertInverterReadings(db, [
          ...dedupMap.values(),
        ]);
        if (acc.provider === "fronius") await db.query(
          `INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, message)
           VALUES ($1, 'fetchInverterReadings', $2, $3)`,
          [acc.id, inverterReadingsUpserted > 0, `Collected ${inverterReadingsUpserted} inverter samples`]
        );
      } catch (err) {
        // Historical data failure does not discard real-time readings or block plant alerts.
        await db.query(
          `INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, message)
           VALUES ($1, 'fetchInverterReadings', false, $2)`,
          [acc.id, (err instanceof Error ? err.message : String(err)).slice(0, 480)]
        ).catch(() => undefined);
      }
    }

    // Group bulk query results in memory for fast alert + string-health evaluation
    const recentByPlant = new Map<string, NormalizedReading[]>();
    const providerPlantIdByPlantId = new Map(
      plantsRes.rows.map((p) => [p.id, p.provider_plant_id])
    );
    for (const r of recentBulkRes.rows) {
      const list = recentByPlant.get(r.plant_id) ?? [];
      list.push({
        providerPlantId: providerPlantIdByPlantId.get(r.plant_id) ?? "",
        ts: new Date(r.ts),
        pvW: r.pv_w !== null ? Number(r.pv_w) : null,
        loadW: r.load_w !== null ? Number(r.load_w) : null,
        gridW: r.grid_w !== null ? Number(r.grid_w) : null,
        batteryW: r.battery_w !== null ? Number(r.battery_w) : null,
        batterySoc: r.battery_soc !== null ? Number(r.battery_soc) : null,
        gridVoltageV:
          r.grid_voltage_v !== null ? Number(r.grid_voltage_v) : null,
        gridStatus: r.grid_status,
        workMode: r.work_mode,
        raw: r.raw,
      });
      recentByPlant.set(r.plant_id, list);
    }

    const openAlertsByPlant = new Map<string, OpenAlert[]>();
    for (const a of openBulkRes.rows) {
      const list = openAlertsByPlant.get(a.plant_id) ?? [];
      list.push({
        id: a.id,
        type: a.type,
        severity: a.severity,
        status: a.status,
        openedAt: new Date(a.opened_at),
        data: a.data,
      });
      openAlertsByPlant.set(a.plant_id, list);
    }

    const invertersByPlant = new Map<string, typeof invRowsRes.rows>();
    const allInverterIds: string[] = [];
    for (const inv of invRowsRes.rows) {
      allInverterIds.push(inv.id);
      const list = invertersByPlant.get(inv.plant_id) ?? [];
      list.push(inv);
      invertersByPlant.set(inv.plant_id, list);
    }

    const configsByDevice = new Map<string, MpptConfigMap>();
    const readingsByDevice = new Map<string, NormalizedInverterReading[]>();

    const shouldRunStringDiag =
      allInverterIds.length > 0 && (force || (brtHour >= 6 && brtHour <= 19));

    if (shouldRunStringDiag) {
      const [cfgBulkRes, invHistBulkRes] = await Promise.all([
        db.query<{
          device_id: string;
          mppt_index: number;
          connected: boolean;
          label: string | null;
        }>(
          `SELECT device_id, mppt_index, connected, label
           FROM monitor.device_mppt_config
           WHERE device_id = ANY($1::uuid[])`,
          [allInverterIds]
        ),
        db.query<{
          device_id: string;
          ts: Date;
          ac_power_w: string | null;
          dc_power_w: string | null;
          temperature_c: string | null;
          efficiency_pct: string | null;
          grid_voltage_v: string | null;
          mppts: MpptReading[];
          raw: unknown;
        }>(
          `SELECT r.device_id, r.ts, r.ac_power_w, r.dc_power_w, r.temperature_c, r.efficiency_pct, r.grid_voltage_v, r.mppts, r.raw
           FROM unnest($1::uuid[]) AS ids(device_id)
           CROSS JOIN LATERAL (
             SELECT * FROM monitor.inverter_readings
             WHERE device_id = ids.device_id AND ts >= now() - interval '14 days'
             ORDER BY ts DESC LIMIT 60
           ) r
           ORDER BY r.device_id, r.ts DESC`,
          [allInverterIds]
        ),
      ]);

      for (const row of cfgBulkRes.rows) {
        const cfgMap = configsByDevice.get(row.device_id) ?? {};
        cfgMap[row.mppt_index] = {
          connected: row.connected,
          label: row.label,
        };
        configsByDevice.set(row.device_id, cfgMap);
      }

      const invMetaMap = new Map(invRowsRes.rows.map((r) => [r.id, r]));
      for (const r of invHistBulkRes.rows) {
        const invMeta = invMetaMap.get(r.device_id);
        if (!invMeta) continue;
        const list = readingsByDevice.get(r.device_id) ?? [];
        list.push({
          providerPlantId: invMeta.provider_plant_id,
          providerDeviceId: invMeta.provider_device_id,
          ts: new Date(r.ts),
          acPowerW: r.ac_power_w !== null ? Number(r.ac_power_w) : null,
          dcPowerW: r.dc_power_w !== null ? Number(r.dc_power_w) : null,
          temperatureC:
            r.temperature_c !== null ? Number(r.temperature_c) : null,
          efficiencyPct:
            r.efficiency_pct !== null ? Number(r.efficiency_pct) : null,
          gridVoltageV:
            r.grid_voltage_v !== null ? Number(r.grid_voltage_v) : null,
          mppts: Array.isArray(r.mppts) ? r.mppts : [],
          raw: r.raw,
        });
        readingsByDevice.set(r.device_id, list);
      }
    }

    // 3. Evaluate at the end of acquisition; timestamps received during this
    // cycle must not be mistaken for future samples relative to its start.
    const alertNow = explicitNow ? now : new Date();
    // Evaluate per-plant alerts + deterministic MPPT/string diagnostics
    for (const p of (alertPolicy.generate ? plantsRes.rows : [])) {
      const recentReadings = recentByPlant.get(p.id) ?? [];
      const openAlerts = openAlertsByPlant.get(p.id) ?? [];

      const plantCtx: PlantContext = {
        id: p.id,
        tenantId: p.tenant_id,
        name: p.name,
        kind: p.kind,
        hasBattery: p.has_battery,
        city: p.city,
        timezone: p.timezone,
      };

      const evalRes = evaluateAlerts({
        plant: plantCtx,
        recentReadings,
        openAlerts,
        now: alertNow,
        params: tenantParams,
        monitoringSince: p.created_at ? new Date(p.created_at) : null,
      });
      // A separate watchdog handles silence even if all provider calls fail.
      evalRes.toOpen = evalRes.toOpen.filter(action => action.type !== "no_communication");
      evalRes.toResolve = evalRes.toResolve.filter(action => action.type !== "no_communication");

      if (shouldRunStringDiag) {
        const plantInverters = invertersByPlant.get(p.id) ?? [];
        if (plantInverters.length > 0) {
          const siblingSnapshots: SiblingInverterSnapshot[] = [];
          for (const inv of plantInverters) {
            const hist = readingsByDevice.get(inv.id);
            if (hist?.[0]) {
              siblingSnapshots.push({
                deviceId: inv.id,
                acPowerW: hist[0].acPowerW,
              });
            }
          }

          for (const inv of plantInverters) {
            const allInvReadings = readingsByDevice.get(inv.id) ?? [];
            if (allInvReadings.length === 0) continue;
            const diagRes = evaluateInverterStrings({
              plant: plantCtx,
              deviceId: inv.id,
              deviceLabel: inv.model ?? inv.serial ?? "Inversor",
              recentReadings: allInvReadings.slice(0, 6),
              historicalReadings: allInvReadings,
              mpptConfigs: configsByDevice.get(inv.id),
              siblingInverters: siblingSnapshots,
              openAlerts,
              now: alertNow,
              params: tenantParams,
            });
            evalRes.toOpen.push(...diagRes.toOpen);
            evalRes.toResolve.push(...diagRes.toResolve);
          }
        }
      }

      for (const action of evalRes.toOpen) {
        const ins = await db.query<{ id: string }>(
          `INSERT INTO monitor.alerts (tenant_id, plant_id, type, severity, status, data)
           VALUES ($1, $2, $3, $4, 'aberto', $5)
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [
            p.tenant_id,
            p.id,
            action.type,
            action.severity,
            JSON.stringify(action.data),
          ]
        );
        const alertId = ins.rows[0]?.id;
        if (alertId) {
          alertsOpened += 1;
          if (alertPolicy.sendNotifications) await dispatchAlertNotifications({
            db,
            alertId,
            tenantId: p.tenant_id,
            plantId: p.id,
            plantName: p.name,
            timeZone: p.timezone,
            action,
            severity: action.severity,
            now: alertNow,
            fetchImpl,
          });
        }
      }

      for (const action of evalRes.toResolve) {
        if (!action.alertId) continue;
        const resolved = await db.query(
          `UPDATE monitor.alerts
           SET status = 'resolvido', resolved_at = $2
           WHERE id = $1 AND status <> 'resolvido' RETURNING id`,
          [action.alertId, alertNow.toISOString()]
        );
        if (!resolved.rowCount) continue;
        alertsResolved += 1;

        if (action.notifyRecovery) {
          if (alertPolicy.sendNotifications) await dispatchAlertNotifications({
            db,
            alertId: action.alertId,
            tenantId: p.tenant_id,
            plantId: p.id,
            plantName: p.name,
            timeZone: p.timezone,
            action,
            severity: "info",
            now: alertNow,
            fetchImpl,
          });
        }
      }
    }

    const finishedAtIso = (explicitNow ? now : new Date()).toISOString();
    const durationMs = Date.now() - startedMs;

    const dbOps: Array<Promise<unknown>> = [
      db.query(
        `UPDATE monitor.provider_accounts
         SET status = $3, last_ok_at = CASE WHEN $3 = 'ok' THEN $2::timestamptz ELSE last_ok_at END, last_error = $4
         WHERE id = $1`,
        [acc.id, finishedAtIso, coverageError ? "erro" : "ok", coverageError ?? null]
      ),
      db.query(
        `INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, http_status, message)
         VALUES ($1, 'collect', $2, $3, $4)`,
        [
          acc.id, !coverageError, coverageError ? null : 200,
          coverageError ?? `Collected ${readings.length} readings (${inverterReadingsUpserted} inv) in ${durationMs}ms`,
        ]
      ),
    ];

    if (acc.vault_secret_id && updatedSession !== undefined) {
      const encryptedSession =
        updatedSession !== null
          ? encryptCredentialPayload(updatedSession)
          : null;
      dbOps.push(
        db
          .query(
            `UPDATE monitor.provider_secrets
             SET encrypted_session = $2, session_updated_at = now()
             WHERE id = $1`,
            [acc.vault_secret_id, encryptedSession]
          )
          .catch(() => undefined)
      );
    }

    if (telemetryWarnings.length > 0) {
      dbOps.push(
        db
          .query(
            `INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, message)
             VALUES ($1, 'getDevRealKpi', false, $2)`,
            [acc.id, telemetryWarnings.slice(0, 3).join(" | ").slice(0, 480)]
          )
          .catch(() => undefined)
      );
    }

    await Promise.all(dbOps);

    return {
      timing: {
        accountId: acc.id,
        provider: acc.provider,
        durationMs,
        readings: readings.length,
        status: coverageError ? "error" : "ok",
      },
      readingsUpserted,
      inverterReadingsUpserted,
      dailyUpserted,
      alertsOpened,
      alertsResolved,
      ...(coverageError ? { error: { accountId: acc.id, message: coverageError } } : {}),
    };
  } catch (err) {
    const durationMs = Date.now() - startedMs;
    const msg = err instanceof Error ? err.message : String(err);
    const isLimit = /rate limit|407|40400|429/i.test(msg);

    await Promise.all([
      db
        .query(
          `UPDATE monitor.provider_accounts
           SET status = $2, last_error = $3
           WHERE id = $1`,
          [acc.id, isLimit ? "limite" : "erro", msg.slice(0, 500)]
        )
        .catch(() => undefined),
      db
        .query(
          `INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, message)
           VALUES ($1, 'collect', false, $2)`,
          [acc.id, `${msg.slice(0, 460)} (${durationMs}ms)`]
        )
        .catch(() => undefined),
    ]);

    return {
      timing: {
        accountId: acc.id,
        provider: acc.provider,
        durationMs,
        readings: 0,
        status: "error",
      },
      readingsUpserted,
      inverterReadingsUpserted,
      dailyUpserted,
      alertsOpened,
      alertsResolved,
      error: { accountId: acc.id, message: msg },
    };
  }
}

/** Evaluate actual normalized readings, not just their status flags. The
 * latest timestamp is bounded by the DB clock (or an injected test clock).
 * Persist communication incidents in batches under the same write fence. */
export async function runCommunicationWatchdog(options: {
  db: Pool; tenantId: string; now?: Date; fetchImpl?: FetchLike;
  policy: ReturnType<typeof resolveAlertDeliveryPolicy>;
  params: PartialAlertRuleParams; summary: Pick<CollectSummary, "alertsOpened" | "alertsResolved" | "watchdogNotificationFailures">;
}): Promise<void> {
  const { db, tenantId, now: fixedNow, fetchImpl, policy, params, summary } = options;
  if (!policy.generate) return;
  const [plants, open] = await Promise.all([
    db.query<PlantDbRow & {
      ts: Date | null; grid_status: NormalizedReading["gridStatus"] | null;
      work_mode: NormalizedReading["workMode"] | null; raw: unknown;
      pv_w: string | number | null; load_w: string | number | null;
      grid_w: string | number | null; battery_w: string | number | null;
      battery_soc: string | number | null; grid_voltage_v: string | number | null;
    }>(
      `SELECT p.id,p.tenant_id,p.provider_account_id,p.provider_plant_id,p.name,p.kind,p.has_battery,p.city,p.timezone,p.created_at,
        r.ts,r.pv_w,r.load_w,r.grid_w,r.battery_w,r.battery_soc,r.grid_voltage_v,r.grid_status,r.work_mode,r.raw
        FROM monitor.plants p LEFT JOIN LATERAL (
          SELECT ts,pv_w,load_w,grid_w,battery_w,battery_soc,grid_voltage_v,grid_status,work_mode,raw
          FROM monitor.readings WHERE plant_id=p.id AND ts <= COALESCE($2::timestamptz,clock_timestamp())
          ORDER BY ts DESC LIMIT 1
        ) r ON true WHERE p.tenant_id=$1 AND p.active`, [tenantId, fixedNow?.toISOString() ?? null]
    ),
    db.query<{ id:string; plant_id:string; severity:OpenAlert["severity"]; status:OpenAlert["status"]; opened_at:Date; data: Record<string, unknown> }>(
      `SELECT id,plant_id,severity,status,opened_at,data FROM monitor.alerts
        WHERE tenant_id=$1 AND type='no_communication' AND status<>'resolvido'`,[tenantId]
    )
  ]);
  const now = fixedNow ?? new Date();
  const byPlant = new Map<string, OpenAlert[]>();
  for (const a of open.rows) {
    const list = byPlant.get(a.plant_id) ?? [];
    list.push({id:a.id,type:"no_communication",severity:a.severity,status:a.status,openedAt:new Date(a.opened_at),data:a.data});
    byPlant.set(a.plant_id,list);
  }
  const toOpen: Array<{plant: PlantDbRow; action: AlertOpenAction}> = [];
  const toResolve: Array<{plant: PlantDbRow; action: AlertResolveAction}> = [];
  const number = (value: string | number | null): number | null => {
    if (value === null || (typeof value === "string" && !value.trim())) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  };
  for (const p of plants.rows) {
    const recentReadings: NormalizedReading[] = p.ts ? [{
      providerPlantId:p.provider_plant_id,ts:new Date(p.ts),
      pvW:number(p.pv_w),loadW:number(p.load_w),gridW:number(p.grid_w),
      batteryW:number(p.battery_w),batterySoc:number(p.battery_soc),gridVoltageV:number(p.grid_voltage_v),
      gridStatus:p.grid_status ?? "unknown",workMode:p.work_mode ?? "unknown",raw:p.raw,
    }] : [];
    const evaluation = evaluateCommunicationAlert({
      plant:{id:p.id,tenantId:p.tenant_id,name:p.name,kind:p.kind,hasBattery:p.has_battery,city:p.city,timezone:p.timezone},
      recentReadings,openAlerts:byPlant.get(p.id) ?? [],now,params,monitoringSince:p.created_at ? new Date(p.created_at) : null,
    });
    for (const action of evaluation.toOpen) toOpen.push({plant:p,action});
    for (const action of evaluation.toResolve) if(action.alertId) toResolve.push({plant:p,action});
  }
  // A failed delivery must not prevent subsequent persisted incidents from
  // being processed. Report failures separately from provider collection.
  const notify = async (input: Parameters<typeof dispatchAlertNotifications>[0]) => {
    try {
      const result = await dispatchAlertNotifications(input);
      if (result.failed > 0) summary.watchdogNotificationFailures = (summary.watchdogNotificationFailures ?? 0) + 1;
    } catch {
      summary.watchdogNotificationFailures = (summary.watchdogNotificationFailures ?? 0) + 1;
    }
  };
  // Only returned rows represent actual transitions. Preserve deduplication,
  // tenant scope, notification identity and the existing per-alert policy check.
  for (let i=0;i<toOpen.length;i+=UNNEST_CHUNK_SIZE) {
    const batch=toOpen.slice(i,i+UNNEST_CHUNK_SIZE);
    const result=await db.query<{id:string;plant_id:string}>(
      `INSERT INTO monitor.alerts (tenant_id,plant_id,type,severity,status,data)
       SELECT $1,p.id,'no_communication',x.severity,'aberto',x.data
       FROM jsonb_to_recordset($2::jsonb) AS x(plant_id uuid,severity text,data jsonb)
       JOIN monitor.plants p ON p.id=x.plant_id AND p.tenant_id=$1 AND p.active
       ON CONFLICT DO NOTHING RETURNING id,plant_id`,
      [tenantId,JSON.stringify(batch.map(({plant,action})=>({plant_id:plant.id,severity:action.severity,data:action.data})))]
    );
    summary.alertsOpened += result.rows.length;
    if (!policy.sendNotifications) continue;
    const byId=new Map(batch.map(item=>[item.plant.id,item]));
    for (const row of result.rows) {
      const item=byId.get(row.plant_id);
      if (!item) continue;
      const {plant:p,action}=item;
      await notify({db,alertId:row.id,tenantId,plantId:p.id,plantName:p.name,timeZone:p.timezone,action,severity:action.severity,now,fetchImpl});
    }
  }
  for (let i=0;i<toResolve.length;i+=UNNEST_CHUNK_SIZE) {
    const batch=toResolve.slice(i,i+UNNEST_CHUNK_SIZE);
    const result=await db.query<{id:string;plant_id:string}>(
      `UPDATE monitor.alerts SET status='resolvido',resolved_at=$2
       WHERE tenant_id=$1 AND type='no_communication' AND id=ANY($3::uuid[]) AND status<>'resolvido'
       RETURNING id,plant_id`, [tenantId,now.toISOString(),batch.map(({action})=>action.alertId)]
    );
    summary.alertsResolved += result.rows.length;
    if (!policy.sendNotifications) continue;
    const byAlertId=new Map(batch.map(item=>[item.action.alertId,item]));
    for (const row of result.rows) {
      const item=byAlertId.get(row.id);
      if (!item || item.plant.id!==row.plant_id || !item.action.notifyRecovery) continue;
      const {plant:p,action}=item;
      await notify({db,alertId:row.id,tenantId,plantId:p.id,plantName:p.name,timeZone:p.timezone,action,severity:"info",now,fetchImpl});
    }
  }
}

export async function runCollector(options: {
  db: Pool;
  now?: Date;
  fetchImpl?: FetchLike;
  force?: boolean;
  tenantId?: string;
  accountId?: string;
  signal?: AbortSignal;
  watchdogOnly?: boolean;
}): Promise<CollectSummary> {
  const { db, fetchImpl, force = false, tenantId, accountId, signal, watchdogOnly = false } = options;
  signal?.throwIfAborted();
  const explicitNow = options.now !== undefined;
  const now = options.now ?? new Date();
  const collectStartedMs = Date.now();

  const summary: CollectSummary = {
    durationMs: 0,
    accountsProcessed: 0,
    accountsSkippedByCadence: 0,
    accountsFailed: 0,
    readingsUpserted: 0,
    inverterReadingsUpserted: 0,
    dailyUpserted: 0,
    alertsOpened: 0,
    alertsResolved: 0,
    errors: [],
    accountTimings: [],
  };

  const accountsRes = await db.query<AccountDbRow>(
    `SELECT pa.id, pa.tenant_id, pa.provider, pa.label, pa.base_url, pa.vault_secret_id, pa.status,
            pa.last_ok_at, CASE WHEN $3::boolean THEN NULL ELSE ps.encrypted_payload END AS encrypted_payload,
            CASE WHEN $3::boolean THEN NULL ELSE ps.encrypted_session END AS encrypted_session, ps.session_updated_at
     FROM monitor.provider_accounts pa
     LEFT JOIN monitor.provider_secrets ps ON ps.id = pa.vault_secret_id
     WHERE ($1::uuid IS NULL OR pa.tenant_id=$1::uuid) AND ($2::uuid IS NULL OR pa.id=$2::uuid)
     ORDER BY pa.created_at ASC`, [tenantId ?? null, accountId ?? null, watchdogOnly]
  );

  const touchedTenants = new Set<string>(
    accountsRes.rows.map((a) => a.tenant_id)
  );
  const paramsByTenant = new Map<string, PartialAlertRuleParams>();
  const policiesByTenant = new Map<string, ReturnType<typeof resolveAlertDeliveryPolicy>>();

  if (touchedTenants.size > 0) {
    const paramsRes = await db.query<{
      tenant_id: string;
      params: PartialAlertRuleParams;
      generation_enabled: boolean;
      notifications_enabled: boolean;
    }>(
      `SELECT t.id AS tenant_id, p.params,
          COALESCE((to_jsonb(t)->>'alert_generation_enabled')::boolean, true) AS generation_enabled,
          COALESCE((to_jsonb(t)->>'alert_notifications_enabled')::boolean, true) AS notifications_enabled
       FROM monitor.tenants t LEFT JOIN monitor.tenant_alert_params p ON p.tenant_id=t.id
       WHERE t.id = ANY($1::uuid[])`,
      [[...touchedTenants]]
    );
    for (const row of paramsRes.rows) {
      paramsByTenant.set(row.tenant_id, row.params ?? {});
      policiesByTenant.set(row.tenant_id, resolveAlertDeliveryPolicy({generationEnabled: row.generation_enabled, notificationsEnabled: row.notifications_enabled}));
    }
  }

  // Run all provider accounts in parallel so one slow/throttled provider never delays the others
  const workAccounts = watchdogOnly ? [] : accountsRes.rows;
  const settled = await runWithConcurrency(workAccounts, 4, async (acc) => {
      signal?.throwIfAborted();
      const [outcome] = await Promise.allSettled([collectAccount({
        db,
        acc,
        tenantParams: paramsByTenant.get(acc.tenant_id) ?? {},
        alertPolicy: policiesByTenant.get(acc.tenant_id) ?? resolveAlertDeliveryPolicy({}),
        now,
        explicitNow,
        force,
        fetchImpl,
      })]);
      return outcome;
  });

  for (let i = 0; i < settled.length; i += 1) {
    const res = settled[i];
    const acc = workAccounts[i];
    if (res.status === "fulfilled") {
      const outcome = res.value;
      summary.accountTimings.push(outcome.timing);
      summary.readingsUpserted += outcome.readingsUpserted;
      summary.inverterReadingsUpserted += outcome.inverterReadingsUpserted;
      summary.dailyUpserted += outcome.dailyUpserted;
      summary.alertsOpened += outcome.alertsOpened;
      summary.alertsResolved += outcome.alertsResolved;
      if (outcome.timing.status === "ok") {
        summary.accountsProcessed += 1;
      } else if (outcome.timing.status === "skipped") {
        summary.accountsSkippedByCadence += 1;
      } else {
        summary.accountsFailed += 1;
        if (outcome.error) summary.errors.push(outcome.error);
      }
    } else {
      const msg =
        res.reason instanceof Error ? res.reason.message : String(res.reason);
      summary.accountsFailed += 1;
      summary.errors.push({ accountId: acc.id, message: msg });
      summary.accountTimings.push({
        accountId: acc.id,
        provider: acc.provider,
        durationMs: 0,
        readings: 0,
        status: "error",
      });
    }
  }

  const acquisitionMs = Date.now() - collectStartedMs;
  const watchdogStartedMs = Date.now();
  signal?.throwIfAborted();
  // 4. The always-on scheduler runs this independently of the per-account jobs.
  // One-shot callers run it after their provider jobs, even if those fail.
  for (const tenantId of (accountId && !watchdogOnly ? [] : touchedTenants)) {
    signal?.throwIfAborted();
    const policy = policiesByTenant.get(tenantId) ?? resolveAlertDeliveryPolicy({});
    if (!policy.generate) continue;
    await runCommunicationWatchdog({
      db, tenantId, now: explicitNow ? now : undefined, fetchImpl, policy, params: paramsByTenant.get(tenantId) ?? {}, summary,
    });
    const snapshotsRes = await db.query<{
      plant_id: string;
      name: string;
      city: string | null;
      provider_plant_id: string;
      ts: Date | null;
      grid_status: NormalizedReading["gridStatus"] | null;
      work_mode: NormalizedReading["workMode"] | null;
      raw: unknown;
    }>(
      `SELECT p.id AS plant_id, p.name, p.city, p.provider_plant_id,
              lr.ts, lr.grid_status, lr.work_mode, lr.raw
       FROM monitor.plants p
       LEFT JOIN LATERAL (
         SELECT ts, grid_status, work_mode, raw
         FROM monitor.readings r
         WHERE r.plant_id = p.id
         ORDER BY r.ts DESC
         LIMIT 1
       ) lr ON true
       WHERE p.tenant_id = $1 AND p.active = true AND p.city IS NOT NULL`,
      [tenantId]
    );

    const plantsByCity: Record<string, RegionalPlantSnapshot[]> = {};
    for (const row of snapshotsRes.rows) {
      if (!row.city) continue;
      if (!plantsByCity[row.city]) plantsByCity[row.city] = [];
      plantsByCity[row.city].push({
        plantId: row.plant_id,
        plantName: row.name,
        latestReading: row.ts
          ? {
              providerPlantId: row.provider_plant_id,
              ts: new Date(row.ts),
              pvW: null,
              loadW: null,
              gridW: null,
              batteryW: null,
              batterySoc: null,
              gridVoltageV: null,
              gridStatus: row.grid_status ?? "unknown",
              workMode: row.work_mode ?? "unknown",
              raw: row.raw,
            }
          : null,
      });
    }

    const openRegRes = await db.query<{
      id: string;
      severity: OpenAlert["severity"];
      status: "aberto" | "reconhecido";
      opened_at: Date;
      data: Record<string, unknown>;
    }>(
      `SELECT id, severity, status, opened_at, data
       FROM monitor.alerts
       WHERE tenant_id = $1 AND type = 'regional_outage' AND status <> 'resolvido'`,
      [tenantId]
    );

    const openRegionalAlerts: OpenAlert[] = openRegRes.rows.map((a) => ({
      id: a.id,
      type: "regional_outage",
      severity: a.severity,
      status: a.status,
      openedAt: new Date(a.opened_at),
      city: typeof a.data?.city === "string" ? a.data.city : null,
      data: a.data,
    }));

    const regionalNow = explicitNow ? now : new Date();
    const regEval = evaluateRegional({
      plantsByCity,
      openRegionalAlerts,
      now: regionalNow,
      params: paramsByTenant.get(tenantId) ?? {},
    });

    for (const action of regEval.toOpen) {
      const ins = await db.query<{ id: string }>(
        `INSERT INTO monitor.alerts (tenant_id, plant_id, type, severity, status, data)
         VALUES ($1, NULL, 'regional_outage', $2, 'aberto', $3)
         ON CONFLICT DO NOTHING RETURNING id`,
        [tenantId, action.severity, JSON.stringify(action.data)]
      );
      const alertId = ins.rows[0]?.id;
      if (alertId) {
        summary.alertsOpened += 1;
        if (policy.sendNotifications) await dispatchAlertNotifications({
          db,
          alertId,
          tenantId,
          city: action.city,
          action,
          severity: action.severity,
          now: regionalNow,
          fetchImpl,
        });
      }
    }

    for (const action of regEval.toResolve) {
      if (!action.alertId) continue;
      const resolved = await db.query(
        `UPDATE monitor.alerts SET status = 'resolvido', resolved_at = $2 WHERE id = $1 AND status <> 'resolvido' RETURNING id`,
        [action.alertId, regionalNow.toISOString()]
      );
      if (!resolved.rowCount) continue;
      summary.alertsResolved += 1;
      if (policy.sendNotifications && action.notifyRecovery) await dispatchAlertNotifications({
        db,
        alertId: action.alertId,
        tenantId,
        city: action.city,
        action,
        severity: "info",
        now,
        fetchImpl,
      });
    }
  }

  summary.durationMs = Date.now() - collectStartedMs;
  summary.phaseTimings = { acquisitionMs, watchdogMs: Date.now() - watchdogStartedMs };
  return summary;
}
