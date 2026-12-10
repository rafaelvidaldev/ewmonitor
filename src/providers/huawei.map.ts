import type {
  DeviceKind,
  GridStatus,
  NormalizedDailyEnergy,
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
        gridVoltageV = toFiniteNumber(dmap.ab_u) ?? toFiniteNumber(dmap.a_u);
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
    raw:
      deviceKpis.length > 0
        ? { station: item, devices: deviceKpis }
        : item,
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
