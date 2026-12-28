import type { NormalizedReading } from "../types.js";

export const DEFAULT_FRESHNESS_MINUTES = 10;
export const DEFAULT_MAX_SAMPLE_GAP_MINUTES = 10;

export interface TimedTelemetry {
  ts: Date;
  raw: unknown;
}

/**
 * Timestamp provenance is additive to the legacy reading contract.
 * Existing normalized records already have a measurement timestamp in ts.
 * A provider explicitly marking its timestamp as received/unknown must
 * not be used to claim an electrical event occurred at that time.
 */
export function hasMeasurementTimestamp(reading: TimedTelemetry): boolean {
  const enriched = reading as TimedTelemetry & { measuredAt?: Date | string | null; timestampSource?: string | null };
  if ("measuredAt" in enriched && enriched.measuredAt !== undefined) {
    if (enriched.measuredAt === null || !Number.isFinite(new Date(enriched.measuredAt).getTime())) return false;
  }
  const raw = reading.raw;
  const marker = enriched.timestampSource ?? (raw && typeof raw === "object"
    ? (raw as Record<string, unknown>)._ew_timestamp_source
    : undefined);
  return marker === undefined || marker === null || marker === "measurement" || marker === "measured";
}

export interface EvidenceWindow {
  maxLatestAgeMinutes?: number;
  maxSampleGapMinutes?: number;
}

function positiveMinutes(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

export function isFreshMeasurement(
  reading: TimedTelemetry,
  now: Date,
  maxAgeMinutes = DEFAULT_FRESHNESS_MINUTES
): boolean {
  const age = now.getTime() - reading.ts.getTime();
  return Number.isFinite(age) && age >= 0 &&
    age <= positiveMinutes(maxAgeMinutes, DEFAULT_FRESHNESS_MINUTES) * 60_000 &&
    hasMeasurementTimestamp(reading);
}

/** Invalid/future timestamps aren't usable. Keep unknown-provenance rows
 * in the sequence, so a newer uncertain sample prevents older samples
 * from pretending to be a consecutive run. */
export function orderValidTimestamps<T extends TimedTelemetry>(
  readings: readonly T[],
  now: Date
): T[] {
  return readings.filter((r) => Number.isFinite(r.ts.getTime()) && r.ts.getTime() <= now.getTime())
    .sort((a, b) => b.ts.getTime() - a.ts.getTime());
}

/** Latest distinct samples, with no skipped contradictory/unknown reading and
 * no gap longer than the configured acquisition tolerance. Duplicate
 * timestamps cannot satisfy the required count. All duplicates must agree
 * with the predicate; otherwise that measurement is uncertain.
 */
export function consecutiveEvidence<T extends TimedTelemetry>(
  readings: readonly T[],
  now: Date,
  needed: number,
  predicate: (r: T) => boolean,
  window: EvidenceWindow = {},
  after?: Date
): T[] {
  if (!Number.isInteger(needed) || needed < 1 ||
      (after && !Number.isFinite(after.getTime()))) return [];
  const sorted = orderValidTimestamps(readings, now);
  const latest = sorted[0];
  if (!latest || !isFreshMeasurement(latest, now, window.maxLatestAgeMinutes)) return [];
  const gapMs = positiveMinutes(window.maxSampleGapMinutes, DEFAULT_MAX_SAMPLE_GAP_MINUTES) * 60_000;
  const result: T[] = [];
  for (const sample of sorted) {
    const time = sample.ts.getTime();
    if (after && time <= after.getTime()) break;
    if (!hasMeasurementTimestamp(sample) || !predicate(sample)) break;
    const previous = result[result.length - 1];
    if (previous && previous.ts.getTime() === time) continue;
    if (result.length === needed) break;
    if (previous && previous.ts.getTime() - time > gapMs) break;
    result.push(sample);

    // Validate duplicates at this timestamp even when this is the last
    // required sample. DB writes normally deduplicate but adapters may replay.
    if (sorted.some((r) => r.ts.getTime() === time &&
      (!hasMeasurementTimestamp(r) || !predicate(r)))) return [];
  }
  return result.length === needed ? result : [];
}

export function isFiniteValue(value: number | null): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isNonNegativeValue(value: number | null): value is number {
  return isFiniteValue(value) && value >= 0;
}

export function isValidSoc(value: number | null): value is number {
  return isNonNegativeValue(value) && value <= 100;
}

/** Positive electrical evidence; neither offline nor conflicting state
 * proves a utility outage. A genuine explicit grid-off flag may accompany
 * a genuine fault, but communication-loss cannot support it. */
export function isGridOutageReading(reading: NormalizedReading): boolean {
  if (reading.workMode === "offline" || reading.gridStatus === "on") return false;
  return reading.gridStatus === "off" || reading.workMode === "backup";
}

export function isGridRestoredReading(reading: NormalizedReading): boolean {
  return reading.gridStatus === "on" && reading.workMode === "normal";
}

export function isOperatingReading(reading: NormalizedReading): boolean {
  return reading.workMode === "normal" || reading.workMode === "backup";
}

/** Evidence that a sample actually contains plant data, as opposed to a
 * vendor placeholder response with unknown statuses and entirely null values. */
export function hasTelemetry(reading: NormalizedReading): boolean {
  return isNonNegativeValue(reading.pvW) || isNonNegativeValue(reading.loadW) ||
    isFiniteValue(reading.gridW) || isFiniteValue(reading.batteryW) ||
    isValidSoc(reading.batterySoc) || isNonNegativeValue(reading.gridVoltageV) ||
    ["on", "off"].includes(reading.gridStatus) ||
    ["normal", "backup", "fault"].includes(reading.workMode);
}
