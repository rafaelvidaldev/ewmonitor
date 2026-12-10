import type {
  DeviceKind,
  GridStatus,
  NormalizedDailyEnergy,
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
  return n;
}

function channelToKwh(ch: FroniusChannel | undefined): number | null {
  if (!ch) return null;
  const n = toFiniteNumber(ch.value);
  if (n === null) return null;
  const unit = (ch.unit ?? "").trim().toLowerCase();
  if (unit === "wh") return Number((n / 1000).toFixed(3));
  if (unit === "mwh") return Number((n * 1000).toFixed(3));
  return Number(n.toFixed(3));
}

export function mapFroniusPvSystemToPlantRef(raw: FroniusPvSystemRaw): PlantRef {
  return {
    providerPlantId: raw.pvSystemId,
    name: raw.name?.trim() || raw.pvSystemId,
    kwp: toFiniteNumber(raw.peakPower),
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
      : batChargeW !== null || batDischargeW !== null
        ? (batDischargeW ?? 0) - (batChargeW ?? 0)
        : null;

  const batterySoc = toFiniteNumber(
    pick("BattSOC", "SOC", "StateOfCharge")?.value
  );

  const { gridStatus, workMode } = mapFroniusStatus(flow);
  const parsedTs = flow.data?.logDateTime ? new Date(flow.data.logDateTime) : now;
  const ts = Number.isNaN(parsedTs.getTime()) ? now : parsedTs;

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
    raw: flow,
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
