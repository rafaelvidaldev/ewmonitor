import type { PlantSnapshot, PropertyKind } from "./types";

export interface RawApiPlantInput {
  id: string;
  name: string;
  city?: string | null;
  kwp?: string | number | null;
  has_battery?: boolean | null;
  kind?: string | null;
  capabilities?: { hasBattery: boolean; hasMeter: boolean; microinverter: boolean; exportMode?: "unrestricted" | "zero_export" | "limited" | null };
  export_mode?: "unrestricted" | "zero_export" | "limited" | null;
  property_type?: PropertyKind | null;
  system_type?: "on_grid" | "hybrid" | "micro" | null;
  has_meter?: boolean | null;
  provider?: string | null;
  pv_w?: string | number | null;
  load_w?: string | number | null;
  grid_w?: string | number | null;
  battery_w?: string | number | null;
  battery_soc?: string | number | null;
  grid_status?: "on" | "off" | "unknown" | string | null;
  work_mode?: "normal" | "backup" | "offline" | "fault" | "unknown" | string | null;
  last_ts?: string | null;
  lat?: number | null;
  lon?: number | null;
  lng?: number | null;
}

const DEFAULT_VIDEIRA_LAT = -27.008;
const DEFAULT_VIDEIRA_LON = -51.152;

function toNum(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Normalizes `grid_w` into Clareza 3D sign convention:
 *   +kW = exporting to grid ("Vai p/ rede")
 *   -kW = importing from grid ("Vem da rede")
 *
 * Provider conventions in backend mappers:
 * - Fronius (`PowerGrid`): negative = export, positive = import -> invert sign!
 * - Fox ESS (`gridImportW - gridExportW` in `foxess.map.ts`): positive = import, negative = export -> invert sign!
 * - Huawei (`meter active_power`): positive = export on DTSU666-H -> keep
 * - Intelbras: `null` (on-grid records only have `pac`)
 */
export function normalizeGridKwByProvider(
  provider: string | null | undefined,
  rawGridW: number | null
): number | null {
  if (rawGridW === null) return null;
  const p = (provider ?? "").toLowerCase();
  if (p === "fronius" || p === "foxess") {
    return -rawGridW / 1000;
  }
  return rawGridW / 1000;
}

/**
 * Normalizes `battery_w` into Clareza 3D sign convention:
 *   +kW = charging battery
 *   -kW = discharging battery
 *
 * Provider conventions in backend mappers:
 * - Huawei (`ch_discharge_power`): positive = charging, negative = discharging -> keep
 * - Fronius (`PowerBatt` in Solar.web): negative = charging, positive = discharging -> invert sign!
 * - Fox ESS (`batDischargeW - batChargeW` in `foxess.map.ts`): positive = discharging, negative = charging -> invert sign!
 */
export function normalizeBatteryKwByProvider(
  provider: string | null | undefined,
  rawBatteryW: number | null
): number | null {
  if (rawBatteryW === null) return null;
  const p = (provider ?? "").toLowerCase();
  if (p === "fronius" || p === "foxess") {
    return -rawBatteryW / 1000;
  }
  return rawBatteryW / 1000;
}

/**
 * Adapts the API plant record into a pure `PlantSnapshot` without modifying backend APIs.
 */
export function adaptApiPlantToSnapshot(
  raw: RawApiPlantInput,
  options?: {
    property?: PropertyKind;
    hasMeterOverride?: boolean;
    faultAlertText?: string | null;
  }
): PlantSnapshot {
  const pvW = toNum(raw.pv_w) ?? 0;
  const rawLoadW = toNum(raw.load_w);
  const rawGridW = toNum(raw.grid_w);
  const rawBattW = toNum(raw.battery_w);
  const soc = toNum(raw.battery_soc);

  const hasMeter =
    options?.hasMeterOverride ?? raw.capabilities?.hasMeter ??
    (typeof raw.has_meter === "boolean"
      ? raw.has_meter
      : rawLoadW !== null || rawGridW !== null);

  const loadKw = hasMeter && rawLoadW !== null ? Math.abs(rawLoadW) / 1000 : null;
  const gridKw = hasMeter
    ? normalizeGridKwByProvider(raw.provider, rawGridW)
    : null;
  const batteryKw = normalizeBatteryKwByProvider(raw.provider, rawBattW);

  const gridAvailable =
    raw.grid_status === "off" || raw.work_mode === "backup"
      ? false
      : raw.grid_status === "on"
        ? true
        : null;

  const inverterFault =
    raw.work_mode === "fault"
      ? {
          code: "FAULT",
          text: options?.faultAlertText?.trim() || "Falha no inversor",
        }
      : null;

  const parsedUpdate = raw.last_ts ? new Date(raw.last_ts) : new Date(0);
  const lastUpdate = Number.isFinite(parsedUpdate.getTime()) ? parsedUpdate : new Date(0);
  const kwp = toNum(raw.kwp) ?? 7.2;

  const resolvedProperty: PropertyKind =
    options?.property ??
    (raw.property_type === "casa" ||
    raw.property_type === "solo" ||
    raw.property_type === "galpao"
      ? raw.property_type
      : "casa");

  // Inventory and real positive battery evidence beat a stale default on-grid label.
  // A zero SOC/power placeholder alone is not proof that a battery is connected.
  const resolvedHasBattery = Boolean(raw.capabilities?.hasBattery || raw.has_battery ||
    raw.kind === "hybrid" || raw.system_type === "hybrid" ||
    (soc !== null && soc > 0 && soc <= 100) || (rawBattW !== null && Math.abs(rawBattW) > 50));
  const resolvedMicro = Boolean(raw.capabilities?.microinverter || raw.system_type === "micro" ||
    (raw.provider ?? "").toLowerCase() === "hoymiles");
  const exportMode = raw.capabilities?.exportMode ?? raw.export_mode ?? null;

  return {
    plantId: raw.id,
    name: raw.name,
    city: raw.city?.trim() ? `${raw.city.trim()}, SC` : "Santa Catarina",
    kwp,
    property: resolvedProperty,
    capabilities: {
      hasMeter,
      hasBattery: resolvedHasBattery,
      perModule: false,
      microinverter: resolvedMicro,
      exportLimit: false,
    },
    pvKw: Math.max(0, pvW / 1000),
    loadKw,
    gridKw,
    batteryKw: resolvedHasBattery ? batteryKw : null,
    soc: resolvedHasBattery ? soc : null,
    batteryCapacityKwh: null,
    gridAvailable,
    inverterFault,
    exportMode,
    exportLimited: exportMode === "zero_export" || exportMode === "limited",
    lastUpdate,
    communicationOffline: raw.work_mode === "offline",
    lat: toNum(raw.lat) ?? DEFAULT_VIDEIRA_LAT,
    lon: toNum(raw.lon ?? raw.lng) ?? DEFAULT_VIDEIRA_LON,
  };
}
