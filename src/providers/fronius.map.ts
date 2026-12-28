import { measurementFromIso, telemetryTimestamp, unitIsCompatible } from "./telemetry-metadata.js";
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

export interface FroniusPvSystemRaw {
  pvSystemId: string;
  name?: string;
  peakPower?: number | string | null;
  address?: {
    city?: string | null;
    street?: string | null;
    country?: string | null;
  } | null;
  gpsData?: {
    latitude?: number | string | null;
    longitude?: number | string | null;
  } | null;
  timeZone?: string | null;
  [key: string]: unknown;
}

export interface FroniusDeviceRaw {
  deviceId: string;
  deviceType?: string | null;
  deviceName?: string | null;
  deviceManufacturer?: string | null;
  serialNumber?: string | null;
  isActive?: boolean;
  [key: string]: unknown;
}

export interface FroniusChannel {
  channelName: string;
  channelType?: string;
  unit?: string;
  value: number | string | boolean | null;
}

export interface FroniusFlowDataResponse {
  pvSystemId?: string;
  status?: {
    isOnline?: boolean;
    battMode?: number | string | null;
    backupMode?: boolean | null;
    [key: string]: unknown;
  };
  data?: {
    logDateTime?: string;
    channels?: FroniusChannel[];
  };
  [key: string]: unknown;
}

export interface FroniusAggrDataResponse {
  pvSystemId?: string;
  data?: Array<{
    logDateTime?: string;
    channels?: FroniusChannel[];
  }>;
  [key: string]: unknown;
}

export interface FroniusMappedDevice {
  providerPlantId: string;
  providerDeviceId: string;
  kind: DeviceKind;
  model: string | null;
  serial: string | null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function channelToWatts(ch: FroniusChannel | undefined): number | null {
  if (!ch) return null;
  const n = toFiniteNumber(ch.value);
  if (n === null) return null;
  const unit = (ch.unit ?? "").trim().toLowerCase();
  if (unit === "kw") return n * 1000;
  return unitIsCompatible(unit, "W") ? n : null;
}

function channelToKwh(ch: FroniusChannel | undefined): number | null {
  if (!ch) return null;
  const n = toFiniteNumber(ch.value);
  if (n === null) return null;
  const unit = (ch.unit ?? "").trim().toLowerCase();
  if (unit === "wh") return Number((n / 1000).toFixed(3));
  if (unit === "mwh") return Number((n * 1000).toFixed(3));
  return unitIsCompatible(unit,"kWh") ? Number(n.toFixed(3)) : null;
}

export function mapFroniusPvSystemToPlantRef(raw: FroniusPvSystemRaw): PlantRef {
  // Fronius SWQAPI returns peakPower in Watts-peak (Wp), e.g. 102600 -> 102.6 kWp
  const rawPeak = toFiniteNumber(raw.peakPower);
  const kwp = rawPeak !== null ? Number((rawPeak / 1000).toFixed(3)) : null;

  return {
    providerPlantId: raw.pvSystemId,
    name: raw.name?.trim() || raw.pvSystemId,
    kwp,
    city: raw.address?.city?.trim() || null,
    lat: toFiniteNumber(raw.gpsData?.latitude),
    lng: toFiniteNumber(raw.gpsData?.longitude),
    timezone: raw.timeZone || "America/Sao_Paulo",
    raw,
  };
}

export function mapFroniusDevice(
  pvSystemId: string,
  raw: FroniusDeviceRaw
): FroniusMappedDevice {
  const dtype = (raw.deviceType ?? "").toLowerCase();
  let kind: DeviceKind = "other";
  if (dtype.includes("inverter")) kind = "inverter";
  else if (dtype.includes("battery") || dtype.includes("storage")) kind = "battery";
  else if (dtype.includes("meter") || dtype.includes("sensor")) kind = "meter";

  return {
    providerPlantId: pvSystemId,
    providerDeviceId: String(raw.deviceId),
    kind,
    model: raw.deviceName ?? raw.deviceType ?? null,
    serial: raw.serialNumber ?? null,
  };
}

/**
 * Maps Fronius Solar.web Query API `flowdata` status & channels to GridStatus & WorkMode.
 *
 * TODO(fixtures/fronius/*.json):
 * - Confirm exact backup / off-grid indicator in `fixtures/fronius/backup.json`
 *   (e.g. `status.backupMode`, `PowerGrid === null` or specific channel on GEN24 Plus).
 * - Confirm fault indicator in `fixtures/fronius/fault.json`.
 */
export function mapFroniusStatus(flow: FroniusFlowDataResponse): {
  gridStatus: GridStatus;
  workMode: WorkMode;
} {
  if (flow.status?.isOnline === false) {
    return { gridStatus: "unknown", workMode: "offline" };
  }
  if (flow.status?.backupMode === true) {
    return { gridStatus: "off", workMode: "backup" };
  }
  if (flow.status?.isOnline === true) {
    return { gridStatus: "on", workMode: "normal" };
  }
  return { gridStatus: "unknown", workMode: "unknown" };
}

export function mapFroniusFlowToReading(
  pvSystemId: string,
  flow: FroniusFlowDataResponse,
  now: Date = new Date()
): NormalizedReading {
  const byName = new Map<string, FroniusChannel>();
  for (const ch of flow.data?.channels ?? []) {
    byName.set(ch.channelName, ch);
  }

  const pick = (...names: string[]) => {
    for (const name of names) {
      const found = byName.get(name);
      if (found) return found;
    }
    return undefined;
  };

  const pvW = channelToWatts(pick("PowerPV", "P_PV", "PowerOutput"));
  const loadW = channelToWatts(pick("PowerLoad", "P_Load", "PowerConsumption"));
  const gridW = channelToWatts(pick("PowerGrid", "P_Grid", "PowerFeedIn"));

  const batChargeW = channelToWatts(pick("PowerBattCharge"));
  const batDischargeW = channelToWatts(pick("PowerBattDischarge"));
  const batDirectW = channelToWatts(pick("P_Akku", "PowerBattery"));
  const batteryW =
    batDirectW !== null
      ? batDirectW
      : batChargeW !== null && batDischargeW !== null
        ? batDischargeW - batChargeW
        : null;

  const batterySoc = toFiniteNumber(
    pick("BattSOC", "SOC", "StateOfCharge")?.value
  );

  const { gridStatus, workMode } = mapFroniusStatus(flow);
  const {ts,metadata}=telemetryTimestamp(measurementFromIso(flow.data?.logDateTime),now);

  return {
    providerPlantId: pvSystemId,
    ts,
    pvW,
    loadW,
    gridW,
    batteryW,
    batterySoc,
    gridVoltageV: null,
    gridStatus,
    workMode,
    raw: {...flow,...metadata},
  };
}

export function mapFroniusAggrToDailyEnergy(
  pvSystemId: string,
  day: string,
  aggr: FroniusAggrDataResponse
): NormalizedDailyEnergy {
  const firstEntry = aggr.data?.[0];
  const byName = new Map<string, FroniusChannel>();
  for (const ch of firstEntry?.channels ?? []) {
    byName.set(ch.channelName, ch);
  }

  const pick = (...names: string[]) => {
    for (const name of names) {
      const found = byName.get(name);
      if (found) return found;
    }
    return undefined;
  };

  // TODO(fixtures/fronius/daily.json): confirm exact channel names returned by /aggrdata.
  return {
    providerPlantId: pvSystemId,
    day,
    generatedKwh: channelToKwh(
      pick("EnergyProductionTotal", "EnergyOutput", "E_Day")
    ),
    consumedKwh: channelToKwh(pick("EnergyConsumptionTotal", "EnergyLoad")),
    exportedKwh: channelToKwh(pick("EnergyFeedIn", "EnergyToGrid")),
    importedKwh: channelToKwh(pick("EnergyPurchased", "EnergyFromGrid")),
    raw: aggr,
  };
}

export interface FroniusHistDataPoint {
  logDateTime: string;
  logDuration?: number;
  channels?: FroniusChannel[];
}

export interface FroniusHistDataResponse {
  pvSystemId?: string;
  deviceId?: string;
  data?: FroniusHistDataPoint[];
}

/**
 * Maps a Fronius SWQAPI `/devices/{deviceId}/histdata` point into a unified NormalizedInverterReading.
 * Confirmed against live Fronius Symo 12.5-3-M payloads:
 * - CurrentDC1..N (A), VoltageDC1..N (V) -> MPPT/string readings
 * - EnergyExported (Wh) over logDuration (s) or ApparentPower (VA) -> acPowerW
 * - VoltageA / VoltageB / VoltageC (V) -> gridVoltageV
 * - Temperature / TemperaturePowerstage (°C) -> temperatureC
 */
export function mapFroniusHistPointToInverterReading(
  pvSystemId: string,
  deviceId: string,
  point: FroniusHistDataPoint
): NormalizedInverterReading {
  const byName = new Map<string, FroniusChannel>();
  const mpptIndices = new Set<number>();

  for (const ch of point.channels ?? []) {
    byName.set(ch.channelName, ch);
    const m = /^(?:CurrentDC|VoltageDC)(\d+)$/.exec(ch.channelName);
    if (m) mpptIndices.add(Number(m[1]));
  }

  const mppts: MpptReading[] = Array.from(mpptIndices)
    .sort((a, b) => a - b)
    .map((idx) => {
      const voltageV = toFiniteNumber(byName.get(`VoltageDC${idx}`)?.value);
      const currentA = toFiniteNumber(byName.get(`CurrentDC${idx}`)?.value);
      const powerW =
        voltageV !== null && currentA !== null
          ? Number((voltageV * currentA).toFixed(1))
          : null;
      return { index: idx, voltageV, currentA, powerW };
    });

  const dcSum = mppts.reduce((acc, m) => acc + (m.powerW ?? 0), 0);
  const dcPowerW = mppts.some((m) => m.powerW !== null)
    ? Number(dcSum.toFixed(1))
    : null;

  const durationSec = point.logDuration && point.logDuration > 0 ? point.logDuration : null;
  const exportedKwh = channelToKwh(byName.get("EnergyExported"));
  // EnergyExported is Wh by endpoint contract when unit omitted.
  const energyWh = byName.get("EnergyExported")?.unit ? (exportedKwh !== null ? exportedKwh * 1000 : null)
    : toFiniteNumber(byName.get("EnergyExported")?.value);
  const apparent = byName.get("ApparentPower");
  const apparentVa = unitIsCompatible(apparent?.unit,"VA") ? toFiniteNumber(apparent?.value) : null;
  const pf = toFiniteNumber(byName.get("PowerFactor")?.value);
  const acPowerW = energyWh !== null && durationSec !== null
      ? Number(((energyWh * 3600) / durationSec).toFixed(1))
      : apparentVa !== null && pf !== null && Math.abs(pf)<=1
        ? Number((apparentVa * Math.abs(pf)).toFixed(1))
        : null;

  const efficiencyPct =
    acPowerW !== null && dcPowerW !== null && dcPowerW > 50
      ? Number(Math.min(100, Math.max(0, (acPowerW / dcPowerW) * 100)).toFixed(2))
      : null;

  const gridVoltageV =
    toFiniteNumber(byName.get("VoltageA")?.value) ??
    toFiniteNumber(byName.get("VoltageB")?.value) ??
    toFiniteNumber(byName.get("VoltageC")?.value);

  const temperatureC =
    toFiniteNumber(byName.get("TemperaturePowerstage")?.value) ??
    toFiniteNumber(byName.get("Temperature")?.value);

  const {ts,metadata}=telemetryTimestamp(measurementFromIso(point.logDateTime),new Date());

  return {
    providerPlantId: pvSystemId,
    providerDeviceId: deviceId,
    ts,
    acPowerW,
    dcPowerW,
    temperatureC,
    efficiencyPct,
    gridVoltageV,
    mppts,
    raw: {...point,...metadata},
  };
}
