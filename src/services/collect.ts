import type { Pool } from "pg";
import type { FetchLike } from "../domain/adapter.js";
import { evaluateRegional, type RegionalPlantSnapshot } from "../domain/alerts/regional.js";
import { evaluateAlerts } from "../domain/alerts/rules.js";
import type {
  NormalizedReading,
  OpenAlert,
  PlantContext,
  PlantKind,
  PlantRef,
  ProviderKind,
} from "../domain/types.js";
import { dispatchAlertNotifications } from "./notify.js";
import {
  createProviderAdapter,
  type ProviderAccountRecord,
} from "./provider-factory.js";
import { decryptCredentialPayload } from "./secrets.js";

export interface CollectSummary {
  accountsProcessed: number;
  accountsFailed: number;
  readingsUpserted: number;
  dailyUpserted: number;
  alertsOpened: number;
  alertsResolved: number;
  errors: Array<{ accountId: string; message: string }>;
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

export async function runCollector(options: {
  db: Pool;
  now?: Date;
  fetchImpl?: FetchLike;
}): Promise<CollectSummary> {
  const { db, fetchImpl } = options;
  const now = options.now ?? new Date();

  const summary: CollectSummary = {
    accountsProcessed: 0,
    accountsFailed: 0,
    readingsUpserted: 0,
    dailyUpserted: 0,
    alertsOpened: 0,
    alertsResolved: 0,
    errors: [],
  };

  const accountsRes = await db.query<
    ProviderAccountRecord & { encrypted_payload: string | null }
  >(
    `SELECT pa.id, pa.tenant_id, pa.provider, pa.label, pa.base_url, pa.vault_secret_id, pa.status,
            ps.encrypted_payload
     FROM monitor.provider_accounts pa
     LEFT JOIN monitor.provider_secrets ps ON ps.id = pa.vault_secret_id
     ORDER BY pa.created_at ASC`
  );

  const touchedTenants = new Set<string>();

  for (const acc of accountsRes.rows) {
    touchedTenants.add(acc.tenant_id);
    try {
      if (!acc.encrypted_payload) {
        throw new Error("Missing encrypted credentials for provider account.");
      }

      const decrypted = decryptCredentialPayload(acc.encrypted_payload);
      const adapter = createProviderAdapter(
        { provider: acc.provider as ProviderKind, base_url: acc.base_url },
        decrypted,
        fetchImpl
      );

      const plantsRes = await db.query<PlantDbRow>(
        `SELECT id, tenant_id, provider_account_id, provider_plant_id, name, kind, has_battery, city, timezone
         FROM monitor.plants
         WHERE provider_account_id = $1 AND active = true`,
        [acc.id]
      );

      if (plantsRes.rows.length === 0) {
        summary.accountsProcessed += 1;
        continue;
      }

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

      // 0. Sync devices (inverters, batteries, meters, dongles) if adapter supports listDevices
      if (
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

          const hybridPlantIds = new Set<string>();
          for (const d of devices) {
            const plantRow = plantByProviderId.get(d.providerPlantId);
            if (!plantRow) continue;

            await db.query(
              `INSERT INTO monitor.devices (plant_id, provider_device_id, kind, model, serial)
               VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (plant_id, provider_device_id) DO UPDATE SET
                 kind = EXCLUDED.kind,
                 model = COALESCE(EXCLUDED.model, monitor.devices.model),
                 serial = COALESCE(EXCLUDED.serial, monitor.devices.serial)`,
              [plantRow.id, d.providerDeviceId, d.kind, d.model, d.serial]
            );

            if (d.kind === "battery") {
              hybridPlantIds.add(plantRow.id);
            }
          }

          // Automatically mark plants that have a battery device (e.g. LUNA2000) as hybrid
          for (const pid of hybridPlantIds) {
            await db.query(
              `UPDATE monitor.plants SET kind = 'hybrid', has_battery = true WHERE id = $1`,
              [pid]
            );
          }
        } catch {
          // Non-fatal: continue collecting readings
        }
      }

      // 1. Fetch and upsert real-time readings
      const readings = await adapter.fetchReadings(plantRefs);
      for (const r of readings) {
        const plantRow = plantByProviderId.get(r.providerPlantId);
        if (!plantRow) continue;

        await db.query(
          `INSERT INTO monitor.readings
             (plant_id, ts, pv_w, load_w, grid_w, battery_w, battery_soc, grid_voltage_v, grid_status, work_mode, raw)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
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
            plantRow.id,
            r.ts.toISOString(),
            r.pvW,
            r.loadW,
            r.gridW,
            r.batteryW,
            r.batterySoc,
            r.gridVoltageV,
            r.gridStatus,
            r.workMode,
            JSON.stringify(r.raw ?? {}),
          ]
        );
        summary.readingsUpserted += 1;
      }

      // 2. Fetch and upsert today's daily energy
      const today = formatDayInTimezone(now, "America/Sao_Paulo");
      try {
        const dailyList = await adapter.fetchDailyEnergy(plantRefs, today);
        for (const d of dailyList) {
          const plantRow = plantByProviderId.get(d.providerPlantId);
          if (!plantRow) continue;

          await db.query(
            `INSERT INTO monitor.energy_daily
               (plant_id, day, generated_kwh, consumed_kwh, exported_kwh, imported_kwh)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (plant_id, day) DO UPDATE SET
               generated_kwh = COALESCE(EXCLUDED.generated_kwh, monitor.energy_daily.generated_kwh),
               consumed_kwh = COALESCE(EXCLUDED.consumed_kwh, monitor.energy_daily.consumed_kwh),
               exported_kwh = COALESCE(EXCLUDED.exported_kwh, monitor.energy_daily.exported_kwh),
               imported_kwh = COALESCE(EXCLUDED.imported_kwh, monitor.energy_daily.imported_kwh)`,
            [
              plantRow.id,
              d.day,
              d.generatedKwh,
              d.consumedKwh,
              d.exportedKwh,
              d.importedKwh,
            ]
          );
          summary.dailyUpserted += 1;
        }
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

      // 3. Evaluate per-plant alerts
      for (const p of plantsRes.rows) {
        const recentRes = await db.query<{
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
          `SELECT ts, pv_w, load_w, grid_w, battery_w, battery_soc, grid_voltage_v, grid_status, work_mode, raw
           FROM monitor.readings
           WHERE plant_id = $1
           ORDER BY ts DESC
           LIMIT 5`,
          [p.id]
        );

        const recentReadings: NormalizedReading[] = recentRes.rows.map((r) => ({
          providerPlantId: p.provider_plant_id,
          ts: new Date(r.ts),
          pvW: r.pv_w !== null ? Number(r.pv_w) : null,
          loadW: r.load_w !== null ? Number(r.load_w) : null,
          gridW: r.grid_w !== null ? Number(r.grid_w) : null,
          batteryW: r.battery_w !== null ? Number(r.battery_w) : null,
          batterySoc: r.battery_soc !== null ? Number(r.battery_soc) : null,
          gridVoltageV: r.grid_voltage_v !== null ? Number(r.grid_voltage_v) : null,
          gridStatus: r.grid_status,
          workMode: r.work_mode,
          raw: r.raw,
        }));

        const openRes = await db.query<{
          id: string;
          type: OpenAlert["type"];
          severity: OpenAlert["severity"];
          status: "aberto" | "reconhecido";
          opened_at: Date;
          data: Record<string, unknown>;
        }>(
          `SELECT id, type, severity, status, opened_at, data
           FROM monitor.alerts
           WHERE plant_id = $1 AND status <> 'resolvido'`,
          [p.id]
        );

        const openAlerts: OpenAlert[] = openRes.rows.map((a) => ({
          id: a.id,
          type: a.type,
          severity: a.severity,
          status: a.status,
          openedAt: new Date(a.opened_at),
          data: a.data,
        }));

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
          now,
        });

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
            summary.alertsOpened += 1;
            await dispatchAlertNotifications({
              db,
              alertId,
              tenantId: p.tenant_id,
              plantId: p.id,
              plantName: p.name,
              timeZone: p.timezone,
              action,
              severity: action.severity,
              now,
              fetchImpl,
            });
          }
        }

        for (const action of evalRes.toResolve) {
          if (!action.alertId) continue;
          await db.query(
            `UPDATE monitor.alerts
             SET status = 'resolvido', resolved_at = $2
             WHERE id = $1 AND status <> 'resolvido'`,
            [action.alertId, now.toISOString()]
          );
          summary.alertsResolved += 1;

          if (action.notifyRecovery) {
            await dispatchAlertNotifications({
              db,
              alertId: action.alertId,
              tenantId: p.tenant_id,
              plantId: p.id,
              plantName: p.name,
              timeZone: p.timezone,
              action,
              severity: "info",
              now,
              fetchImpl,
            });
          }
        }
      }

      // Mark account OK and log success
      await db.query(
        `UPDATE monitor.provider_accounts
         SET status = 'ok', last_ok_at = $2, last_error = NULL
         WHERE id = $1`,
        [acc.id, now.toISOString()]
      );
      await db.query(
        `INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, http_status, message)
         VALUES ($1, 'collect', true, 200, $2)`,
        [acc.id, `Collected ${readings.length} readings`]
      );

      summary.accountsProcessed += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isLimit = /rate limit|407|40400|429/i.test(msg);
      summary.accountsFailed += 1;
      summary.errors.push({ accountId: acc.id, message: msg });

      await db.query(
        `UPDATE monitor.provider_accounts
         SET status = $2, last_error = $3
         WHERE id = $1`,
        [acc.id, isLimit ? "limite" : "erro", msg.slice(0, 500)]
      );
      await db.query(
        `INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, message)
         VALUES ($1, 'collect', false, $2)`,
        [acc.id, msg.slice(0, 500)]
      );
    }
  }

  // 4. Evaluate regional outages per tenant
  for (const tenantId of touchedTenants) {
    const snapshotsRes = await db.query<{
      plant_id: string;
      name: string;
      city: string | null;
      provider_plant_id: string;
      ts: Date | null;
      grid_status: NormalizedReading["gridStatus"] | null;
      work_mode: NormalizedReading["workMode"] | null;
    }>(
      `SELECT p.id AS plant_id, p.name, p.city, p.provider_plant_id,
              lr.ts, lr.grid_status, lr.work_mode
       FROM monitor.plants p
       LEFT JOIN LATERAL (
         SELECT ts, grid_status, work_mode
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
              raw: {},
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

    const regEval = evaluateRegional({
      plantsByCity,
      openRegionalAlerts,
      now,
    });

    for (const action of regEval.toOpen) {
      const ins = await db.query<{ id: string }>(
        `INSERT INTO monitor.alerts (tenant_id, plant_id, type, severity, status, data)
         VALUES ($1, NULL, 'regional_outage', $2, 'aberto', $3)
         RETURNING id`,
        [tenantId, action.severity, JSON.stringify(action.data)]
      );
      const alertId = ins.rows[0]?.id;
      if (alertId) {
        summary.alertsOpened += 1;
        await dispatchAlertNotifications({
          db,
          alertId,
          tenantId,
          city: action.city,
          action,
          severity: action.severity,
          now,
          fetchImpl,
        });
      }
    }

    for (const action of regEval.toResolve) {
      if (!action.alertId) continue;
      await db.query(
        `UPDATE monitor.alerts SET status = 'resolvido', resolved_at = $2 WHERE id = $1`,
        [action.alertId, now.toISOString()]
      );
      summary.alertsResolved += 1;
      await dispatchAlertNotifications({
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

  return summary;
}
