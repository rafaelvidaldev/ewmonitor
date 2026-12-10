import type {
  GridStatus,
  NormalizedDailyEnergy,
  NormalizedReading,
  PlantRef,
  WorkMode,
} from "../domain/types.js";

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

  return {
    providerPlantId,
    name,
    kwp: toFiniteNumber(raw.capacity),
    // TODO(fixtures/huawei/stations.json): confirm whether Huawei station list
    // exposes hybrid/battery indicator or if kind/hasBattery must be inferred
    // from getDevList (devTypeId = 39 battery / hybrid inverter model).
    city: null,
    lat: toFiniteNumber(raw.latitude),
    lng: toFiniteNumber(raw.longitude),
    timezone: "America/Sao_Paulo",
    raw,
  };
}

/**
 * Maps Huawei FusionSolar real_health_state / device status fields to GridStatus & WorkMode.
 *
 * TODO(fixtures/huawei/*.json):
 * - Confirm real_health_state codes from real station fixtures (1 = disconnected/offline,
 *   2 = faulty, 3 = healthy/normal per Huawei Northbound docs — verify with real payloads).
 * - Confirm exact hybrid backup / off-grid status code & fields from `getDevRealKpi`
 *   in `fixtures/huawei/backup.json` (disjuntor da rede desligado).
 */
export function mapHuaweiStatus(dataItemMap: Record<string, unknown>): {
  gridStatus: GridStatus;
  workMode: WorkMode;
} {
  const healthState = toFiniteNumber(dataItemMap.real_health_state);

  // Per Huawei FusionSolar Northbound API docs:
  // real_health_state: 1 = disconnected, 2 = faulty, 3 = healthy
  if (healthState === 1) {
    return { gridStatus: "unknown", workMode: "offline" };
  }
  if (healthState === 2) {
    return { gridStatus: "unknown", workMode: "fault" };
  }
  if (healthState === 3) {
    // TODO(fixtures/huawei/backup.json): distinguish `normal` vs `backup` (grid_status = 'off')
    // once real hybrid inverter telemetry (getDevRealKpi) is captured in fixtures/huawei/backup.json.
    return { gridStatus: "on", workMode: "normal" };
  }

  return { gridStatus: "unknown", workMode: "unknown" };
}

export function mapHuaweiRealKpiToReading(
  item: HuaweiStationRealKpiItem,
  now: Date = new Date()
): NormalizedReading {
  const map = item.dataItemMap ?? {};
  const { gridStatus, workMode } = mapHuaweiStatus(map);

  // TODO(fixtures/huawei/normal.json & backup.json):
  // getStationRealKpi provides station-level KPIs (real_health_state, day_power, etc.).
  // Instantaneous W fields (pv_w, load_w, grid_w, battery_w, battery_soc, grid_voltage_v)
  // for hybrid systems require device-level getDevRealKpi mapping confirmed via real fixtures.
  const activePowerKw = toFiniteNumber(map.active_power);
  const pvW = activePowerKw !== null ? activePowerKw * 1000 : null;

  return {
    providerPlantId: item.stationCode,
    ts: now,
    pvW,
    loadW: null,
    gridW: null,
    batteryW: null,
    batterySoc: toFiniteNumber(map.battery_soc),
    gridVoltageV: toFiniteNumber(map.grid_voltage),
    gridStatus,
    workMode,
    raw: item,
  };
}

export function mapHuaweiDailyKpiToEnergy(
  item: HuaweiDailyKpiItem,
  day: string
): NormalizedDailyEnergy {
  const map = item.dataItemMap ?? {};

  // TODO(fixtures/huawei/daily.json): confirm exact daily energy keys returned
  // by getKpiStationDay for EnergieWende's plants (e.g. inverter_power, use_power,
  // ongrid_power, buy_power).
  return {
    providerPlantId: item.stationCode,
    day,
    generatedKwh: toFiniteNumber(map.inverter_power),
    consumedKwh: toFiniteNumber(map.use_power),
    exportedKwh: toFiniteNumber(map.ongrid_power),
    importedKwh: toFiniteNumber(map.buy_power),
    raw: item,
  };
}
