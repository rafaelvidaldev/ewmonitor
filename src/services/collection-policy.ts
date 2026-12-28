import type { NormalizedReading, ProviderKind } from "../domain/types.js";

const MINUTE = 60_000;
export const MAX_FUTURE_SKEW_MS = 5 * MINUTE;

export function minimumCadenceMs(provider: ProviderKind, plantCount: number): number {
  // Preserve existing manufacturer-specific API budgets; scheduler ticks are not API calls.
  return (provider === "foxess" ? Math.max(4.2, plantCount * 2) : 3.8) * MINUTE;
}

export function shouldCollectAccount(options: {
  provider: ProviderKind;
  plantCount: number;
  now: Date;
  lastAttempt: Date | null;
  lastOk: Date | null;
  status: string;
  force: boolean;
}): boolean {
  const last = options.lastAttempt ?? options.lastOk;
  if (!last || !Number.isFinite(new Date(last).getTime())) return true;
  const elapsed = options.now.getTime() - new Date(last).getTime();
  const cadence = minimumCadenceMs(options.provider, options.plantCount);
  // Even a manual request must not repeatedly hammer a rate-limited manufacturer.
  if (options.status === "limite") return elapsed >= Math.max(cadence, 15 * MINUTE);
  // Force may refresh optional history after a due collection; it must not bypass provider budgets.
  return elapsed >= cadence;
}

export function inspectReadingCoverage(
  readings: NormalizedReading[],
  plantIds: readonly string[],
  now: Date,
  maxAgeMs: number
) {
  const expected = new Set(plantIds);
  const fresh = new Set<string>();
  const measured = new Set<string>();
  const received = new Set<string>();
  const unverified = new Set<string>();
  const valid = readings.filter((r) => {
    const ts = r.ts.getTime();
    const hasData = [r.pvW, r.loadW, r.gridW, r.batteryW, r.batterySoc, r.gridVoltageV]
      .some((v) => typeof v === "number" && Number.isFinite(v));
    if (!expected.has(r.providerPlantId) || !Number.isFinite(ts) ||
        ts > now.getTime() + MAX_FUTURE_SKEW_MS ||
        (!hasData && r.workMode === "unknown" && r.gridStatus === "unknown")) return false;
    if (now.getTime() - ts <= maxAgeMs) {
      fresh.add(r.providerPlantId);
      const source = r.raw && typeof r.raw === "object" ? (r.raw as Record<string,unknown>)._ew_timestamp_source : null;
      if (source === "measurement") measured.add(r.providerPlantId);
      else if (source === "received") received.add(r.providerPlantId);
      else unverified.add(r.providerPlantId);
    }
    return true;
  });
  return {
    valid,
    expectedCount: expected.size,
    freshCount: fresh.size,
    measuredFreshCount: measured.size,
    receivedOnlyFreshCount: [...received].filter(id=>!measured.has(id)).length,
    unverifiedFreshCount: [...unverified].filter(id=>!measured.has(id)&&!received.has(id)).length,
    missingCount: expected.size - fresh.size,
    rejectedCount: readings.length - valid.length,
  };
}
