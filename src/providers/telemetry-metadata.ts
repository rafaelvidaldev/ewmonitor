/** Preserve existing ts storage while honestly annotating its provenance. */
export function measurementFromIso(value: unknown): Date | null {
  // Never interpret a timezone-free timestamp in the server's local timezone.
  if (typeof value !== "string" || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value.trim())) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}
export function telemetryTimestamp(measuredAt: Date | null, receivedAt: Date) {
  const measured = measuredAt !== null && Number.isFinite(measuredAt.getTime());
  return {
    ts: measured ? measuredAt! : receivedAt,
    metadata: { _ew_timestamp_source: measured ? "measurement" as const : "received" as const,
      _ew_received_at: receivedAt.toISOString() }
  };
}
/** Explicit incompatible unit is never silently treated as W, V, A or kWh.
 * Legacy omitted unit keeps its endpoint-specific contract for compatibility.
 */
export function unitIsCompatible(unit: unknown, expected: string): boolean {
  const normalized = typeof unit === "string" ? unit.trim().toLowerCase() : "";
  return !normalized || normalized === expected.toLowerCase();
}
