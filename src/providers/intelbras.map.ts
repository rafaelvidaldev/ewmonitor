import type {
  DeviceKind,
  GridStatus,
  NormalizedDailyEnergy,
  NormalizedReading,
  PlantRef,
  WorkMode,
} from "../domain/types.js";

/**
 * Raw shapes returned by https://ens-server.intelbras.com.br/api/
 * (verified against solar-plus-intelbras 0.1.4).
 * TODO: refine exact nested field names once live fixtures from a real
 * Intelbras Solar Plus account are captured into fixtures/intelbras/*.json.
 */
export interface IntelbrasPlantRaw {
  id?: number | string;
  plant_id?: number | string;
  name?: string;
  plant_name?: string;
  capacity?: number | string | null;
  peak_power?: number | string | null;
  kwp?: number | string | null;
  city?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  status?: string | number | null;
  pac?: number | string | null;
  energy_today?: number | string | null;
  [key: string]: unknown;
}

export interface IntelbrasInverterRaw {
  id?: number | string;
  sn?: string;
  serial?: string;
  serial_number?: string;
  model?: string | null;
  name?: string | null;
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
  const kwp =
    toFiniteNumber(raw.kwp) ??
    toFiniteNumber(raw.peak_power) ??
    toFiniteNumber(raw.capacity);

  return {
    providerPlantId: id,
    name,
    kwp,
    kind: "on_grid",
    hasBattery: false,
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
    raw.sn ?? raw.serial_number ?? raw.serial ?? null;
  const providerDeviceId = String(raw.id ?? serial ?? "inverter");
  return {
    providerPlantId,
    providerDeviceId,
    kind: "inverter",
    model: raw.model ? String(raw.model) : raw.name ? String(raw.name) : "Inversor Intelbras",
    serial: serial ? String(serial) : null,
  };
}

/**
 * Extracts the latest numeric value from an Intelbras `/plants/:id/records` response.
 * Records may come as `{ data: [{ value, time }] }`, `{ records: [...] }`, or flat array.
 */
export function extractLatestRecordValue(payload: unknown): {
  value: number | null;
  ts: Date | null;
} {
  const items = extractArray<Record<string, unknown>>(payload, [
    "records",
    "data",
    "items",
    "values",
  ]);
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const it = items[i];
    if (!it || typeof it !== "object") continue;
    const v =
      toFiniteNumber(it.value) ??
      toFiniteNumber(it.pac) ??
      toFiniteNumber(it.energy_today) ??
      toFiniteNumber(it.y);
    if (v !== null) {
      const rawTs = it.time ?? it.timestamp ?? it.date ?? it.created_at ?? it.x;
      const parsedTs =
        typeof rawTs === "string" || typeof rawTs === "number"
          ? new Date(rawTs)
          : null;
      return {
        value: v,
        ts: parsedTs && !Number.isNaN(parsedTs.getTime()) ? parsedTs : null,
      };
    }
  }
  return { value: null, ts: null };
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

  // `pac` in Intelbras Solar Plus is AC power (W or kW depending on endpoint; records `pac` is typically W)
  const rawPac =
    latestPac.value ??
    toFiniteNumber(d.pac) ??
    toFiniteNumber(d.power) ??
    toFiniteNumber(d.current_power);

  const statusStr = String(d.status ?? "").toLowerCase();
  let workMode: WorkMode = "unknown";
  let gridStatus: GridStatus = "unknown";

  if (statusStr.includes("fault") || statusStr.includes("erro") || statusStr.includes("alarm")) {
    workMode = "fault";
    gridStatus = "unknown";
  } else if (statusStr.includes("off") || statusStr.includes("disconnect")) {
    workMode = "offline";
    gridStatus = "unknown";
  } else if (rawPac !== null || statusStr.includes("on") || statusStr.includes("normal")) {
    workMode = "normal";
    gridStatus = "on";
  }

  return {
    providerPlantId,
    ts: latestPac.ts ?? now,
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
  return {
    providerPlantId,
    day,
    generatedKwh: latest.value !== null ? Number(latest.value.toFixed(3)) : null,
    consumedKwh: null,
    exportedKwh: null,
    importedKwh: null,
    raw: energyRecords,
  };
}
