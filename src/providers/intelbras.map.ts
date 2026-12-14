import type {
  DeviceKind,
  GridStatus,
  NormalizedDailyEnergy,
  NormalizedReading,
  PlantRef,
  WorkMode,
} from "../domain/types.js";

/**
 * Raw shapes verified against live https://ens-server.intelbras.com.br/api/v2/ responses.
 */
export interface IntelbrasPlantRaw {
  id?: number | string;
  plant_id?: number | string;
  name?: string;
  plant_name?: string;
  capacityInstalled?: number | string | null;
  capacity?: number | string | null;
  peak_power?: number | string | null;
  kwp?: number | string | null;
  city?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  online?: boolean | null;
  offgrid?: boolean | null;
  status?: string | number | null;
  last_record?: string | null;
  pac?: number | string | null;
  energy_today?: number | string | null;
  [key: string]: unknown;
}

export interface IntelbrasInverterRaw {
  id?: number | string;
  sn?: string;
  serial?: string;
  serialNumber?: string;
  serial_number?: string;
  model?: string | null;
  name?: string | null;
  inverterModel?: {
    pnIntelbras?: string | null;
    manufacturer?: string | null;
    pnManufacturer?: string | null;
  } | null;
  status?: string | number | null;
  [key: string]: unknown;
}

export interface IntelbrasMappedDevice {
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

export function extractArray<T>(payload: unknown, keys: string[]): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload && typeof payload === "object") {
    const rec = payload as Record<string, unknown>;
    for (const k of keys) {
      if (Array.isArray(rec[k])) return rec[k] as T[];
    }
    if (rec.data && typeof rec.data === "object") {
      const inner = rec.data as Record<string, unknown>;
      for (const k of keys) {
        if (Array.isArray(inner[k])) return inner[k] as T[];
      }
    }
  }
  return [];
}

export function mapIntelbrasPlantToPlantRef(raw: IntelbrasPlantRaw): PlantRef {
  const id = String(raw.id ?? raw.plant_id ?? "");
  const name = String(raw.name ?? raw.plant_name ?? id).trim() || id;
  const kwpRaw =
    toFiniteNumber(raw.capacityInstalled) ??
    toFiniteNumber(raw.kwp) ??
    toFiniteNumber(raw.peak_power) ??
    toFiniteNumber(raw.capacity);
  const kwp = kwpRaw !== null ? Number(kwpRaw.toFixed(3)) : null;

  return {
    providerPlantId: id,
    name,
    kwp,
    kind: raw.offgrid ? "hybrid" : "on_grid",
    hasBattery: Boolean(raw.offgrid),
    city: raw.city ? String(raw.city).trim() : null,
    lat: toFiniteNumber(raw.latitude),
    lng: toFiniteNumber(raw.longitude),
    timezone: "America/Sao_Paulo",
    raw,
  };
}

export function mapIntelbrasInverter(
  providerPlantId: string,
  raw: IntelbrasInverterRaw
): IntelbrasMappedDevice {
  const serial =
    raw.serialNumber ?? raw.sn ?? raw.serial_number ?? raw.serial ?? null;
  const providerDeviceId = String(raw.id ?? serial ?? "inverter");
  const model =
    raw.inverterModel?.pnIntelbras ??
    raw.name ??
    raw.model ??
    "Inversor Intelbras";

  return {
    providerPlantId,
    providerDeviceId,
    kind: "inverter",
    model: model ? String(model) : "Inversor Intelbras",
    serial: serial ? String(serial) : null,
  };
}

/**
 * Extracts the latest numeric value from an Intelbras `/v2/plants/:id/records` response.
 * Verified live shape: `{ data: { rows: [{ date: "2026-12-14 09:00", total: 4250 }], total: 4250 }, status: 200 }`
 */
export function extractLatestRecordValue(payload: unknown): {
  value: number | null;
  ts: Date | null;
  aggregateTotal: number | null;
} {
  let aggregateTotal: number | null = null;
  if (payload && typeof payload === "object") {
    const rec = payload as Record<string, unknown>;
    if (rec.data && typeof rec.data === "object") {
      aggregateTotal = toFiniteNumber(
        (rec.data as Record<string, unknown>).total
      );
    } else {
      aggregateTotal = toFiniteNumber(rec.total);
    }
  }

  const items = extractArray<Record<string, unknown>>(payload, [
    "rows",
    "records",
    "data",
    "items",
    "values",
  ]);
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const it = items[i];
    if (!it || typeof it !== "object") continue;
    const v =
      toFiniteNumber(it.total) ??
      toFiniteNumber(it.value) ??
      toFiniteNumber(it.pac) ??
      toFiniteNumber(it.energy_today) ??
      toFiniteNumber(it.y);
    if (v !== null) {
      const rawTs = it.date ?? it.time ?? it.timestamp ?? it.created_at ?? it.x;
      const parsedTs =
        typeof rawTs === "string" || typeof rawTs === "number"
          ? new Date(
              typeof rawTs === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(rawTs)
                ? rawTs.replace(" ", "T") + ":00-03:00"
                : rawTs
            )
          : null;
      return {
        value: v,
        ts: parsedTs && !Number.isNaN(parsedTs.getTime()) ? parsedTs : null,
        aggregateTotal,
      };
    }
  }
  return { value: null, ts: null, aggregateTotal };
}

export function mapIntelbrasReading(
  providerPlantId: string,
  detail: unknown,
  pacRecords: unknown,
  now: Date
): NormalizedReading {
  const d =
    detail && typeof detail === "object"
      ? (detail as Record<string, unknown>)
      : {};
  const latestPac = extractLatestRecordValue(pacRecords);

  const rawPac =
    latestPac.value ??
    toFiniteNumber(d.pac) ??
    toFiniteNumber(d.power) ??
    toFiniteNumber(d.current_power);

  const statusStr = String(d.status ?? "").toLowerCase();
  const isOnline = typeof d.online === "boolean" ? d.online : null;

  let workMode: WorkMode = "unknown";
  let gridStatus: GridStatus = "unknown";

  if (
    statusStr.includes("fault") ||
    statusStr.includes("erro") ||
    statusStr.includes("alarm") ||
    statusStr.includes("abnormal")
  ) {
    workMode = "fault";
    gridStatus = "unknown";
  } else if (
    isOnline === false ||
    statusStr.includes("off") ||
    statusStr.includes("disconnect")
  ) {
    workMode = "offline";
    gridStatus = "unknown";
  } else if (
    isOnline === true ||
    rawPac !== null ||
    statusStr.includes("on") ||
    statusStr.includes("normal")
  ) {
    workMode = "normal";
    gridStatus = "on";
  }

  const lastRecTs =
    typeof d.last_record === "string" ? new Date(d.last_record) : null;
  const ts =
    latestPac.ts ??
    (lastRecTs && !Number.isNaN(lastRecTs.getTime()) ? lastRecTs : now);

  return {
    providerPlantId,
    ts,
    pvW: rawPac !== null ? Math.round(rawPac) : null,
    loadW: null,
    gridW: null,
    batteryW: null,
    batterySoc: null,
    gridVoltageV: null,
    gridStatus,
    workMode,
    raw: { detail: d, pacRecords },
  };
}

export function mapIntelbrasDailyEnergy(
  providerPlantId: string,
  day: string,
  energyRecords: unknown
): NormalizedDailyEnergy {
  const latest = extractLatestRecordValue(energyRecords);
  const kwh = latest.aggregateTotal ?? latest.value;
  return {
    providerPlantId,
    day,
    generatedKwh: kwh !== null ? Number(kwh.toFixed(3)) : null,
    consumedKwh: null,
    exportedKwh: null,
    importedKwh: null,
    raw: energyRecords,
  };
}
