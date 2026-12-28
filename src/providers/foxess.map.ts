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

export interface FoxEssDeviceRaw {
  deviceSN: string;
  stationID?: string;
  stationName?: string;
  deviceType?: string;
  status?: number;
  hasBattery?: boolean;
  hasPV?: boolean;
  [key: string]: unknown;
}

export interface FoxEssRealDataItem {
  variable: string;
  name?: string;
  unit?: string;
  value: number | string | null;
}

export interface FoxEssRealQueryResult {
  deviceSN?: string;
  time?: string;
  datas?: FoxEssRealDataItem[];
  [key: string]: unknown;
}

export interface FoxEssReportItem {
  variable: string;
  unit?: string;
  values?: Array<number | null>;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function toWatts(item: FoxEssRealDataItem | undefined): number | null {
  if (!item) return null;
  const num = toFiniteNumber(item.value);
  if (num === null) return null;
  const unit = (item.unit ?? "").trim().toLowerCase();
  if (unit === "kw") return num * 1000;
  return unitIsCompatible(unit, "W") ? num : null;
}

export function mapFoxEssDeviceToPlantRef(raw: FoxEssDeviceRaw): PlantRef {
  const hasBattery = Boolean(raw.hasBattery);
  return {
    // FoxCloud Open API queries real-time and report endpoints by deviceSN.
    // stationID is preserved in `raw`.
    providerPlantId: raw.deviceSN,
    name: raw.stationName || raw.deviceSN,
    kind: hasBattery ? "hybrid" : "on_grid",
    hasBattery,
    timezone: "America/Sao_Paulo",
    raw,
  };
}

/**
 * Maps Fox ESS real-time variables to GridStatus & WorkMode.
 *
 * TODO(fixtures/foxess/*.json):
 * - Confirm exact `runningState` / `workMode` values from real fixtures in
 *   `fixtures/foxess/normal.json`, `backup.json`, `offline.json`, and `fault.json`.
 * - Confirm whether `epsPower` / `RVolt === 0` or a specific `runningState` string
 *   identifies backup mode (disjuntor da rede desligado) on EnergieWende's Fox ESS models.
 */
export function mapFoxEssStatus(
  byVar: Map<string, FoxEssRealDataItem>,
  deviceStatus?: number
): {
  gridStatus: GridStatus;
  workMode: WorkMode;
} {
  // Per FoxCloud Open API device/list docs: status 3 = offline, 2 = fault, 1 = online
  // TODO(fixtures/foxess/offline.json & fault.json): verify device status codes with real fixtures.
  if (deviceStatus === 3) {
    return { gridStatus: "unknown", workMode: "offline" };
  }
  if (deviceStatus === 2) {
    return { gridStatus: "unknown", workMode: "fault" };
  }

  const runningState = String(byVar.get("runningState")?.value ?? "")
    .trim()
    .toLowerCase();

  if (runningState.includes("fault")) {
    return { gridStatus: "unknown", workMode: "fault" };
  }
  if (runningState.includes("off-grid") || runningState.includes("eps") || runningState.includes("backup")) {
    return { gridStatus: "off", workMode: "backup" };
  }
  if (runningState.includes("on-grid") || runningState.includes("normal")) {
    return { gridStatus: "on", workMode: "normal" };
  }

  return { gridStatus: "unknown", workMode: "unknown" };
}

export function mapFoxEssRealQueryToReading(
  sn: string,
  result: FoxEssRealQueryResult,
  now: Date = new Date()
): NormalizedReading {
  const byVar = new Map<string, FoxEssRealDataItem>();
  for (const item of result.datas ?? []) {
    byVar.set(item.variable, item);
  }

  const pvW = toWatts(byVar.get("pvPower"));
  const loadW = toWatts(byVar.get("loadsPower"));

  const gridImportW = toWatts(byVar.get("gridConsumptionPower"));
  const gridExportW = toWatts(byVar.get("feedinPower"));
  const gridW =
    gridImportW !== null && gridExportW !== null
      ? gridImportW - gridExportW
      : null;

  const batChargeW = toWatts(byVar.get("batChargePower"));
  const batDischargeW = toWatts(byVar.get("batDischargePower"));
  const batteryW =
    batChargeW !== null && batDischargeW !== null
      ? batDischargeW - batChargeW
      : null;

  const batterySoc = unitIsCompatible(byVar.get("SoC")?.unit,"%") ? toFiniteNumber(byVar.get("SoC")?.value) : null;
  const gridVoltageV = unitIsCompatible(byVar.get("RVolt")?.unit,"V") ? toFiniteNumber(byVar.get("RVolt")?.value) : null;

  const { gridStatus, workMode } = mapFoxEssStatus(byVar);

  const {ts: validTs, metadata} = telemetryTimestamp(measurementFromIso(result.time),now);
  const raw = { ...result, ...metadata };

  return {
    providerPlantId: sn,
    ts: validTs,
    pvW,
    loadW,
    gridW,
    batteryW,
    batterySoc,
    gridVoltageV,
    gridStatus,
    workMode,
    raw,
  };
}

export function mapFoxEssReportToDailyEnergy(
  sn: string,
  day: string,
  items: FoxEssReportItem[]
): NormalizedDailyEnergy {
  const sumVariable = (name: string): number | null => {
    const found = items.find((i) => i.variable === name);
    if (!found || !found.values || found.values.length === 0) return null;
    const nums = found.values.filter(
      (v): v is number => typeof v === "number" && Number.isFinite(v)
    );
    if (nums.length === 0) return null;
    return Number(nums.reduce((acc, v) => acc + v, 0).toFixed(3));
  };

  // TODO(fixtures/foxess/daily.json): confirm variable names & units in report/query response.
  return {
    providerPlantId: sn,
    day,
    generatedKwh: sumVariable("generation"),
    consumedKwh: sumVariable("loads"),
    exportedKwh: sumVariable("feedin"),
    importedKwh: sumVariable("gridConsumption"),
    raw: items,
  };
}

export interface FoxEssMappedDevice {
  providerPlantId: string;
  providerDeviceId: string;
  kind: DeviceKind;
  model: string | null;
  serial: string | null;
}

export function mapFoxEssDevice(raw: FoxEssDeviceRaw): FoxEssMappedDevice {
  return {
    providerPlantId: raw.deviceSN,
    providerDeviceId: raw.deviceSN,
    kind: "inverter",
    model: raw.deviceType ?? "Fox ESS Inverter",
    serial: raw.deviceSN,
  };
}

/**
 * Maps FoxCloud `/op/v0/device/real/query` into the unified NormalizedInverterReading model
 * (including PV1..PV8 MPPT voltage/current/power, AC power, temperature, and grid voltage)
 * so Fox ESS enters the exact same deterministic string diagnostics engine as Fronius.
 */
export function mapFoxEssRealQueryToInverterReading(
  sn: string,
  result: FoxEssRealQueryResult,
  now: Date = new Date()
): NormalizedInverterReading {
  const byVar = new Map<string, FoxEssRealDataItem>();
  for (const item of result.datas ?? []) {
    byVar.set(item.variable, item);
  }

  const mppts: MpptReading[] = [];
  for (let i = 1; i <= 8; i += 1) {
    const vItem = byVar.get(`pv${i}Volt`);
    const v = unitIsCompatible(vItem?.unit,"V") ? toFiniteNumber(vItem?.value) : null;
    const aItem = byVar.get(`pv${i}Current`);
    const a = unitIsCompatible(aItem?.unit,"A") ? toFiniteNumber(aItem?.value) : null;
    const pItem = byVar.get(`pv${i}Power`);
    const pW =
      toWatts(pItem) ??
      (v !== null && a !== null ? Number((v * a).toFixed(1)) : null);
    if (v !== null || a !== null || pW !== null) {
      mppts.push({ index: i, voltageV: v, currentA: a, powerW: pW });
    }
  }

  const dcSum = mppts.reduce((acc, m) => acc + (m.powerW ?? 0), 0);
  const dcPowerW =
    mppts.length > 0 ? Number(dcSum.toFixed(1)) : toWatts(byVar.get("pvPower"));
  const acPowerW =
    toWatts(byVar.get("generationPower")) ?? toWatts(byVar.get("pvPower"));
  const temperatureC =
    toFiniteNumber(byVar.get("invTemperation")?.value) ??
    toFiniteNumber(byVar.get("ambientTemperation")?.value);
  const gridVoltageV = unitIsCompatible(byVar.get("RVolt")?.unit,"V") ? toFiniteNumber(byVar.get("RVolt")?.value) : null;
  const efficiencyPct =
    acPowerW !== null && dcPowerW !== null && dcPowerW > 50
      ? Number(Math.min(100, Math.max(0, (acPowerW / dcPowerW) * 100)).toFixed(2))
      : null;

  const {ts: validTs, metadata} = telemetryTimestamp(measurementFromIso(result.time),now);
  const raw = { ...result, ...metadata };

  return {
    providerPlantId: sn,
    providerDeviceId: sn,
    ts: validTs,
    acPowerW,
    dcPowerW,
    temperatureC,
    efficiencyPct,
    gridVoltageV,
    mppts,
    raw,
  };
}

/**
 * Extracts per-inverter MPPT telemetry directly from the already-fetched
 * FoxESS `/op/v0/device/real/query` payload stored in `readings.raw`,
 * eliminating duplicate real-time API queries per cycle.
 */
export function extractFoxEssInverterReadingsFromRaw(
  providerPlantId: string,
  ts: Date,
  raw: unknown
): NormalizedInverterReading[] {
  if (!raw || typeof raw !== "object") return [];
  const rec = raw as FoxEssRealQueryResult;
  if (!Array.isArray(rec.datas) || rec.datas.length === 0) return [];
  const received = measurementFromIso(rec._ew_received_at) ?? ts;
  return [mapFoxEssRealQueryToInverterReading(providerPlantId, rec, received)];
}
