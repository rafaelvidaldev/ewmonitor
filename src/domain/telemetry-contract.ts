/** Additive API v2 projection. Never reinterpret stored v1 fields or pretend reception is measurement. */
export type TimestampSource = "measurement" | "received" | "unknown";
export type ReadingState = "recent" | "stale" | "offline" | "missing";
export type MetricQuality = "reported" | "missing" | "invalid" | "unverified_direction";
export interface Metric<Unit extends string> { value: number | null; unit: Unit; quality: MetricQuality }
export interface TelemetryInput {
  provider?: unknown;
  last_ts?: unknown;
  ts?: unknown;
  raw?: unknown;
  timestamp_source?: unknown;
  received_at?: unknown;
  pv_w?: unknown;
  load_w?: unknown;
  grid_w?: unknown;
  battery_w?: unknown;
  battery_soc?: unknown;
  grid_voltage_v?: unknown;
  grid_status?: unknown;
  work_mode?: unknown;
}
function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}
function dateIso(value: unknown): string | null {
  if (!(value instanceof Date) && (typeof value !== "string" || value.trim() === "")) return null;
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}
function metric<U extends string>(value: unknown, unit: U, min = -Infinity, max = Infinity): Metric<U> {
  if (value === null || value === undefined || (typeof value === "string" && value.trim() === ""))
    return { value: null, unit, quality: "missing" };
  const valid = typeof value === "number" || (typeof value === "string" && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim()));
  const n = valid ? Number(value) : NaN;
  return Number.isFinite(n) && n >= min && n <= max
    ? { value: Object.is(n, -0) ? 0 : n, unit, quality: "reported" }
    : { value: null, unit, quality: "invalid" };
}
function signedMetric(provider: unknown, value: unknown): Metric<"W"> {
  const m = metric(value, "W");
  if (m.value === null || m.value === 0) return m;
  // V1 Fronius/Fox ESS: +import/+discharge; Huawei: +export/+charge.
  // Never guess the sign of unknown manufacturers or Intelbras without real fixtures.
  if (provider === "foxess" || provider === "fronius") return {...m, value: -m.value};
  if (provider === "huawei") return m;
  return {...m, value: null, quality: "unverified_direction"};
}
export function recordState(iso: string | null, nowMs = Date.now()): ReadingState {
  const ts = iso === null ? NaN : Date.parse(iso);
  if (!Number.isFinite(ts) || ts > nowMs + 5 * 60_000) return "missing";
  const age = Math.max(0, nowMs - ts);
  return age < 10 * 60_000 ? "recent" : age < 30 * 60_000 ? "stale" : "offline";
}

export function telemetryContractV2(input: TelemetryInput, nowMs = Date.now()) {
  const raw = asObject(input.raw);
  const recordedAt = dateIso(input.last_ts ?? input.ts);
  const source = input.timestamp_source ?? raw._ew_timestamp_source;
  const timestampSource: TimestampSource = recordedAt && (source === "measurement" || source === "received") ? source : "unknown";
  const measuredAt = timestampSource === "measurement" ? recordedAt : null;
  const receivedAt = dateIso(input.received_at ?? raw._ew_received_at)
    ?? (timestampSource === "received" ? recordedAt : null);
  const state = recordState(recordedAt, nowMs);
  return {
    schemaVersion: 2 as const,
    recordedAt, measuredAt, receivedAt, timestampSource,
    recordState: state,
    measurementState: recordState(measuredAt, nowMs),
    metrics: {
      photovoltaicPower: metric(input.pv_w, "W", 0),
      consumptionPower: metric(input.load_w, "W", 0),
      gridExportPower: signedMetric(input.provider, input.grid_w),
      batteryChargePower: signedMetric(input.provider, input.battery_w),
      batteryStateOfCharge: metric(input.battery_soc, "%", 0, 100),
      // A scalar voltage has no verified phase-reference information.
      gridVoltage: { ...metric(input.grid_voltage_v, "V", 0), reference: "unknown" as const },
    },
    operational: {
      gridStatus: input.grid_status === "on" || input.grid_status === "off" ? input.grid_status : "unknown",
      workMode: ["normal","backup","offline","fault"].includes(String(input.work_mode)) ? String(input.work_mode) : "unknown",
      current: state === "recent" && timestampSource === "measurement",
    },
  };
}
export type TelemetryContractV2 = ReturnType<typeof telemetryContractV2>;
