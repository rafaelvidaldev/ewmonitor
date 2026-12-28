import { telemetryTimestamp } from "./telemetry-metadata.js";
import type {
  DeviceKind,
  GridStatus,
  MpptReading,
  NormalizedDailyEnergy,
  NormalizedInverterReading,
  NormalizedReading,
  PlantRef,
  WorkMode,
} from "../domain/types.js";

export interface HuaweiMappedDevice {
  providerPlantId: string;
  providerDeviceId: string;
  kind: DeviceKind;
  model: string | null;
  serial: string | null;
  devTypeId: number;
  devName: string | null;
}

export function mapHuaweiDevTypeToKind(devTypeId: number): DeviceKind {
  if (devTypeId === 1 || devTypeId === 38) return "inverter";
  if (devTypeId === 39) return "battery";
  if (devTypeId === 47) return "meter";
  return "other";
}

export function mapHuaweiDevice(raw: HuaweiDeviceRaw): HuaweiMappedDevice {
  return {
    providerPlantId: raw.stationCode,
    providerDeviceId: String(raw.id),
    kind: mapHuaweiDevTypeToKind(raw.devTypeId),
    model: (raw.model ?? raw.invType ?? null) ? String(raw.model ?? raw.invType) : null,
    serial: raw.esnCode ? String(raw.esnCode) : null,
    devTypeId: raw.devTypeId,
    devName: raw.devName ? String(raw.devName) : null,
  };
}

export interface HuaweiStationRaw {
  plantCode?: string;
  stationCode?: string;
  plantName?: string;
  stationName?: string;
  capacity?: number | string | null;
  plantAddress?: string | null;
  stationAddr?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  [key: string]: unknown;
}

export interface HuaweiStationRealKpiItem {
  stationCode: string;
  dataItemMap?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface HuaweiDeviceRaw {
  id: number | string;
  stationCode: string;
  devTypeId: number;
  model?: string | null;
  invType?: string | null;
  devName?: string | null;
  esnCode?: string | null;
  [key: string]: unknown;
}

export interface HuaweiDeviceRealKpiItem {
  devId: number | string;
  sn?: string;
  dataItemMap?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface HuaweiDailyKpiItem {
  stationCode: string;
  collectTime?: number;
  dataItemMap?: Record<string, unknown>;
  [key: string]: unknown;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function mapHuaweiStationToPlantRef(raw: HuaweiStationRaw): PlantRef {
  const providerPlantId = String(raw.plantCode ?? raw.stationCode ?? "");
  const name = String(raw.plantName ?? raw.stationName ?? providerPlantId);
  const addr = String(raw.plantAddress ?? raw.stationAddr ?? "").trim();

  return {
    providerPlantId,
    name,
    kwp: toFiniteNumber(raw.capacity),
    city: addr ? addr.split(",")[0].trim() : null,
    lat: toFiniteNumber(raw.latitude),
    lng: toFiniteNumber(raw.longitude),
    timezone: "America/Sao_Paulo",
    raw,
  };
}

/**
 * Maps Huawei FusionSolar real_health_state & device status fields to GridStatus & WorkMode.
 *
 * Verified against real Huawei Northbound responses:
 * - real_health_state: 1 = disconnected/offline, 2 = faulty, 3 = healthy/normal
 * - device run_state: 0 = disconnected, 1 = running; inverter_state: 512 = on-grid generating
 *
 * TODO(fixtures/huawei/backup.json):
 * - Confirm exact hybrid backup / off-grid `inverter_state` code once captured
 *   with the grid breaker turned off on a Huawei hybrid (L1/M1 + LUNA2000) plant.
 */
export function mapHuaweiStatus(dataItemMap: Record<string, unknown>): {
  gridStatus: GridStatus;
  workMode: WorkMode;
} {
  const healthState = toFiniteNumber(dataItemMap.real_health_state);

  if (healthState === 1) {
    return { gridStatus: "unknown", workMode: "offline" };
  }
  if (healthState === 2) {
    return { gridStatus: "unknown", workMode: "fault" };
  }
  if (healthState === 3) {
    return { gridStatus: "on", workMode: "normal" };
  }

  return { gridStatus: "unknown", workMode: "unknown" };
}

/**
 * Extracts phase-to-neutral grid voltage (V) from a Huawei inverter `dataItemMap`.
 *
 * - Three-phase inverters (all 3 phases a_u/b_u/c_u > 50V): returns the average
 *   phase-to-neutral voltage (e.g. ~220-235 V on 380/220V grids) instead of the
 *   line-to-line `ab_u` (~380-407 V).
 * - Single-phase / split-phase inverters (e.g. SUN2000-L1 where c_u = 0 and
 *   a_u ≈ 115V while ab_u ≈ 230V): returns `ab_u`, falling back to active phase.
 */
export function extractHuaweiGridVoltageV(
  dmap: Record<string, unknown>
): number | null {
  const phaseVolts = [
    toFiniteNumber(dmap.a_u),
    toFiniteNumber(dmap.b_u),
    toFiniteNumber(dmap.c_u),
  ].filter((v): v is number => v !== null && v > 50);

  if (phaseVolts.length === 3) {
    const avg = phaseVolts.reduce((a, b) => a + b, 0) / phaseVolts.length;
    return Number(avg.toFixed(1));
  }

  const abU = toFiniteNumber(dmap.ab_u);
  if (abU !== null && abU > 0) return Number(abU.toFixed(1));

  if (phaseVolts.length > 0) {
    const avg = phaseVolts.reduce((a, b) => a + b, 0) / phaseVolts.length;
    return Number(avg.toFixed(1));
  }

  return toFiniteNumber(dmap.a_u);
}

export function mapHuaweiRealKpiToReading(
  item: HuaweiStationRealKpiItem,
  now: Date = new Date(),
  deviceKpis: Array<{ devTypeId: number; kpi: HuaweiDeviceRealKpiItem }> = []
): NormalizedReading {
  const map = item.dataItemMap ?? {};
  const { gridStatus, workMode } = mapHuaweiStatus(map);

  // Aggregate real-time device KPIs across inverters (devTypeId 1, 38),
  // batteries (devTypeId 39), and power sensors (devTypeId 47) belonging to this station.
  let pvKwSum = 0;
  let hasPv = false;
  let gridVoltageV: number | null = toFiniteNumber(map.grid_voltage);
  let batterySoc: number | null = toFiniteNumber(map.battery_soc);
  let batteryW: number | null = null;
  let gridW: number | null = null;

  for (const { devTypeId, kpi } of deviceKpis) {
    const dmap = kpi.dataItemMap ?? {};

    if (devTypeId === 1 || devTypeId === 38) {
      // Confirmed from real Huawei SUN2000-5KTL-L1 / 15KTL-M5 payloads:
      // mppt_power (kW) and active_power (kW), ab_u / a_u (V).
      const kw =
        toFiniteNumber(dmap.active_power) ?? toFiniteNumber(dmap.mppt_power);
      if (kw !== null) {
        pvKwSum += kw;
        hasPv = true;
      }
      if (gridVoltageV === null) {
        gridVoltageV = extractHuaweiGridVoltageV(dmap);
      }
    } else if (devTypeId === 39) {
      const soc = toFiniteNumber(dmap.battery_soc);
      if (soc !== null) batterySoc = soc;
      const chDis = toFiniteNumber(dmap.ch_discharge_power);
      if (chDis !== null) batteryW = chDis;
    } else if (devTypeId === 47) {
      const meterW = toFiniteNumber(dmap.active_power);
      if (meterW !== null) gridW = meterW;
    }
  }

  if (!hasPv) {
    const stationActiveKw = toFiniteNumber(map.active_power);
    if (stationActiveKw !== null) {
      pvKwSum = stationActiveKw;
      hasPv = true;
    }
  }

  const pvW = hasPv ? Math.round(pvKwSum * 1000) : null;

  return {
    providerPlantId: item.stationCode,
    ts: now,
    pvW,
    loadW: null,
    gridW,
    batteryW,
    batterySoc,
    gridVoltageV,
    gridStatus,
    workMode,
    // The real-time response has no verified device measurement timestamp.
    raw: {
      ...(deviceKpis.length > 0 ? { station: item, devices: deviceKpis } : item),
      ...telemetryTimestamp(null,now).metadata,
    },
  };
}

export function mapHuaweiDailyKpiToEnergy(
  item: HuaweiDailyKpiItem,
  day: string
): NormalizedDailyEnergy {
  const map = item.dataItemMap ?? {};

  return {
    providerPlantId: item.stationCode,
    day,
    generatedKwh:
      toFiniteNumber(map.inverter_power) ?? toFiniteNumber(map.day_power),
    consumedKwh: toFiniteNumber(map.use_power),
    exportedKwh: toFiniteNumber(map.ongrid_power),
    importedKwh: toFiniteNumber(map.buy_power),
    raw: item,
  };
}

/**
 * Extracts per-inverter MPPT/string telemetry directly from the already-fetched
 * Huawei Northbound reading (`raw.devices`), requiring ZERO extra API calls.
 */
export function extractHuaweiInverterReadingsFromRaw(
  providerPlantId: string,
  ts: Date,
  raw: unknown
): NormalizedInverterReading[] {
  if (!raw || typeof raw !== "object") return [];
  const rec = raw as {
    devices?: Array<{
      devTypeId?: number;
      kpi?: { devId?: number | string; dataItemMap?: Record<string, unknown> };
    }>;
  };
  if (!Array.isArray(rec.devices)) return [];

  const out: NormalizedInverterReading[] = [];
  for (const dev of rec.devices) {
    if (dev.devTypeId !== 1 && dev.devTypeId !== 38) continue;
    const devId = dev.kpi?.devId;
    if (devId === undefined || devId === null) continue;
    const dmap = dev.kpi?.dataItemMap ?? {};

    const mppts: MpptReading[] = [];
    for (let s = 1; s <= 36; s += 1) {
      const u = toFiniteNumber(dmap[`pv${s}_u`]);
      const i = toFiniteNumber(dmap[`pv${s}_i`]);
      if (u === null && i === null) continue;
      // Skip completely dead trailing channels (both 0 V and 0 A) unless lower channels are active
      const voltageV = u;
      const currentA = i;
      const powerW =
        voltageV !== null && currentA !== null
          ? Number((voltageV * currentA).toFixed(1))
          : null;
      mppts.push({ index: s, voltageV, currentA, powerW });
    }

    // Trim trailing all-zero channels (e.g. pv5..pv26 = 0V/0A on a 4-string inverter)
    // while keeping any channel that has voltage > 0 (like parallel unused strings 995V / 0A)
    while (
      mppts.length > 0 &&
      (mppts[mppts.length - 1].voltageV ?? 0) === 0 &&
      (mppts[mppts.length - 1].currentA ?? 0) === 0
    ) {
      mppts.pop();
    }

    const activeKw = toFiniteNumber(dmap.active_power);
    const mpptKw = toFiniteNumber(dmap.mppt_power);
    const tempC = toFiniteNumber(dmap.temperature);
    const effPct = toFiniteNumber(dmap.efficiency);
    const gridVoltageV = extractHuaweiGridVoltageV(dmap);

    out.push({
      providerPlantId,
      providerDeviceId: String(devId),
      ts,
      acPowerW: activeKw !== null ? Number((activeKw * 1000).toFixed(1)) : null,
      dcPowerW: mpptKw !== null ? Number((mpptKw * 1000).toFixed(1)) : null,
      temperatureC: tempC,
      efficiencyPct: effPct,
      gridVoltageV,
      mppts,
      raw: { ...dev.kpi, ...telemetryTimestamp(null,ts).metadata },
    });
  }

  return out;
}
