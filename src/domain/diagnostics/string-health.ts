import {
  mergeAlertParams,
  type PartialAlertRuleParams,
} from "../alerts/params.js";
import { isWithinLocalHourWindow } from "../alerts/rules.js";
import type {
  AlertEvaluationResult,
  AlertOpenAction,
  AlertResolveAction,
  AlertSeverity,
  MpptReading,
  NormalizedInverterReading,
  OpenAlert,
  PlantContext,
} from "../types.js";

export interface MpptConfigMap {
  [mpptIndex: number]: {
    connected: boolean;
    label?: string | null;
  };
}

export interface SiblingInverterSnapshot {
  deviceId: string;
  acPowerW: number | null;
}

export interface EvaluateInverterStringsInput {
  plant: PlantContext;
  deviceId: string;
  deviceLabel: string;
  /** Recent readings for this inverter (any order; sorted internally) */
  recentReadings: NormalizedInverterReading[];
  /** Historical readings (e.g. last 7-14 days in solar hours) for baseline learning */
  historicalReadings: NormalizedInverterReading[];
  /** Manual connected/disconnected override per MPPT index */
  mpptConfigs?: MpptConfigMap;
  /** Other inverters of the same plant at the same timestamp (optional) */
  siblingInverters?: SiblingInverterSnapshot[];
  /** Currently open alerts for this plant (filtered to this device by data.deviceId) */
  openAlerts: OpenAlert[];
  now: Date;
  params?: PartialAlertRuleParams;
}

export interface LearnedMpptBaseline {
  activeMppts: Set<number>;
  expectedShareByMppt: Map<number, number>;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function getReadingPowerW(r: NormalizedInverterReading): number {
  if (r.acPowerW !== null && Number.isFinite(r.acPowerW)) return r.acPowerW;
  if (r.dcPowerW !== null && Number.isFinite(r.dcPowerW)) return r.dcPowerW;
  return r.mppts.reduce((acc, m) => acc + (m.powerW ?? 0), 0);
}

/**
 * Deterministic baseline learning (zero paid AI):
 * Scans historical readings during solar hours above minInverterPowerW to learn
 * which MPPT/string inputs normally carry current and their typical share of inverter current.
 */
export function learnActiveMpptBaseline(params: {
  historicalReadings: NormalizedInverterReading[];
  timeZone: string;
  windowStartHour: number;
  windowEndHour: number;
  minInverterPowerW: number;
  minActiveCurrentA: number;
  minBaselineSamples: number;
}): LearnedMpptBaseline {
  const {
    historicalReadings,
    timeZone,
    windowStartHour,
    windowEndHour,
    minInverterPowerW,
    minActiveCurrentA,
    minBaselineSamples,
  } = params;

  const activeHits = new Map<number, number>();
  const sharesByMppt = new Map<number, number[]>();

  for (const r of historicalReadings) {
    if (
      !isWithinLocalHourWindow(r.ts, timeZone, windowStartHour, windowEndHour)
    ) {
      continue;
    }
    if (getReadingPowerW(r) < minInverterPowerW) continue;

    const totalCurrent = r.mppts.reduce(
      (sum, m) => sum + Math.max(0, m.currentA ?? 0),
      0
    );

    for (const m of r.mppts) {
      const cur = m.currentA ?? 0;
      if (cur >= minActiveCurrentA) {
        activeHits.set(m.index, (activeHits.get(m.index) ?? 0) + 1);
        if (totalCurrent > 0) {
          const arr = sharesByMppt.get(m.index) ?? [];
          arr.push(cur / totalCurrent);
          sharesByMppt.set(m.index, arr);
        }
      }
    }
  }

  const activeMppts = new Set<number>();
  const expectedShareByMppt = new Map<number, number>();

  for (const [idx, hits] of activeHits.entries()) {
    if (hits >= minBaselineSamples) {
      activeMppts.add(idx);
      const shares = sharesByMppt.get(idx) ?? [];
      if (shares.length > 0) {
        expectedShareByMppt.set(idx, median(shares));
      }
    }
  }

  return { activeMppts, expectedShareByMppt };
}

function findMppt(r: NormalizedInverterReading, idx: number): MpptReading | null {
  return r.mppts.find((m) => m.index === idx) ?? null;
}

/**
 * Deterministic MPPT / string problem detector (zero LLM / zero paid AI).
 * Evaluates:
 * 1. Auto-learned normal active MPPTs -> detects string_loss when current drops to ~0.
 * 2. Deviation vs (a) peer MPPTs on same inverter, (b) own historical share, (c) sibling inverters.
 * 3. Respects solar hours, min inverter power, consecutive cycles, deduplication, and manual
 *    `device_mppt_config.connected === false` (ignoring disconnected inputs even with parallel voltage).
 */
export function evaluateInverterStrings(
  input: EvaluateInverterStringsInput
): AlertEvaluationResult {
  const cfg = mergeAlertParams(input.params).stringDiagnostics;
  const tz = input.plant.timezone || "America/Sao_Paulo";
  const mpptConfigs = input.mpptConfigs ?? {};

  const toOpen: AlertOpenAction[] = [];
  const toResolve: AlertResolveAction[] = [];

  // Filter open alerts belonging to this specific inverter
  const deviceOpenAlerts = input.openAlerts.filter(
    (a) =>
      (a.type === "string_loss" || a.type === "string_deviation") &&
      String(a.data?.deviceId ?? "") === input.deviceId
  );

  const findOpenForMppt = (
    type: "string_loss" | "string_deviation",
    mpptIndex: number
  ) =>
    deviceOpenAlerts.find(
      (a) => a.type === type && Number(a.data?.mpptIndex) === mpptIndex
    );

  // Immediately resolve any open alert on inputs manually marked as NOT connected
  for (const alert of deviceOpenAlerts) {
    const idx = Number(alert.data?.mpptIndex);
    if (Number.isFinite(idx) && mpptConfigs[idx]?.connected === false) {
      toResolve.push({
        kind: "resolve",
        type: alert.type,
        alertId: alert.id,
        plantId: input.plant.id,
        notifyRecovery: false,
        notifyAudience: "team_only",
        data: {
          deviceId: input.deviceId,
          deviceLabel: input.deviceLabel,
          mpptIndex: idx,
          reason: "marked_disconnected",
        },
      });
    }
  }

  // Only analyze during solar window
  if (
    !isWithinLocalHourWindow(
      input.now,
      tz,
      cfg.windowStartHour,
      cfg.windowEndHour
    )
  ) {
    return { toOpen, toResolve };
  }

  const sortedRecent = [...input.recentReadings].sort(
    (a, b) => b.ts.getTime() - a.ts.getTime()
  );

  // Filter recent readings that are inside the solar window and above min power
  const validRecent = sortedRecent.filter(
    (r) =>
      isWithinLocalHourWindow(
        r.ts,
        tz,
        cfg.windowStartHour,
        cfg.windowEndHour
      ) && getReadingPowerW(r) >= cfg.minInverterPowerW
  );

  if (validRecent.length === 0) {
    return { toOpen, toResolve };
  }

  // Learn normal active MPPTs from historical readings
  const baseline = learnActiveMpptBaseline({
    historicalReadings: input.historicalReadings,
    timeZone: tz,
    windowStartHour: cfg.windowStartHour,
    windowEndHour: cfg.windowEndHour,
    minInverterPowerW: cfg.minInverterPowerW,
    minActiveCurrentA: cfg.minActiveCurrentA,
    minBaselineSamples: cfg.minBaselineSamples,
  });

  // Candidate MPPTs = union of learned active MPPTs + explicitly connected MPPTs + seen in latest reading
  const latest = validRecent[0];
  const candidateSet = new Set<number>([
    ...baseline.activeMppts,
    ...latest.mppts.map((m) => m.index),
  ]);
  for (const [k, v] of Object.entries(mpptConfigs)) {
    if (v.connected) candidateSet.add(Number(k));
  }

  const windowSlice = validRecent.slice(0, cfg.consecutiveCycles);
  const hasEnoughCycles = windowSlice.length >= cfg.consecutiveCycles;

  // Optional comparison (c): sibling inverters median AC power
  const siblingPowers = (input.siblingInverters ?? [])
    .filter((s) => s.deviceId !== input.deviceId && (s.acPowerW ?? 0) >= cfg.minInverterPowerW)
    .map((s) => s.acPowerW as number);
  const siblingMedianW = siblingPowers.length > 0 ? median(siblingPowers) : null;

  for (const idx of Array.from(candidateSet).sort((a, b) => a - b)) {
    // Skip inputs explicitly marked as NOT connected (even if voltage > 0 in parallel!)
    if (mpptConfigs[idx]?.connected === false) continue;

    // Only evaluate MPPTs that are either learned as normally active OR explicitly configured as connected
    const isExpectedActive =
      baseline.activeMppts.has(idx) || mpptConfigs[idx]?.connected === true;
    if (!isExpectedActive) continue;

    const latestMppt = findMppt(latest, idx);
    const latestCurrent = latestMppt?.currentA ?? 0;

    // --------------------------------------------------------------
    // Check 1: String / MPPT loss (current < minActiveCurrentA for N cycles)
    // --------------------------------------------------------------
    const openLoss = findOpenForMppt("string_loss", idx);
    const allLost =
      hasEnoughCycles &&
      windowSlice.every((r) => {
        const m = findMppt(r, idx);
        return (m?.currentA ?? 0) < cfg.minActiveCurrentA;
      });

    if (allLost && !openLoss) {
      toOpen.push({
        kind: "open",
        type: "string_loss",
        severity: "alta",
        plantId: input.plant.id,
        notifyAudience: "team_only",
        data: {
          deviceId: input.deviceId,
          deviceLabel: input.deviceLabel,
          mpptIndex: idx,
          currentA: latestCurrent,
          voltageV: latestMppt?.voltageV ?? null,
          consecutiveCycles: cfg.consecutiveCycles,
          comparison: "baseline_active_loss",
        },
      });
      continue;
    }

    if (openLoss && latestCurrent >= cfg.minActiveCurrentA) {
      toResolve.push({
        kind: "resolve",
        type: "string_loss",
        alertId: openLoss.id,
        plantId: input.plant.id,
        notifyRecovery: true,
        notifyAudience: "team_only",
        data: {
          deviceId: input.deviceId,
          deviceLabel: input.deviceLabel,
          mpptIndex: idx,
          currentA: latestCurrent,
        },
      });
    }

    // --------------------------------------------------------------
    // Check 2: Deviation vs peers (a), own history (b), or sibling inverters (c)
    // --------------------------------------------------------------
    const openDev = findOpenForMppt("string_deviation", idx);

    const computeCycleDeviation = (r: NormalizedInverterReading): {
      pct: number;
      source: "peers" | "history" | "siblings" | "none";
    } => {
      const m = findMppt(r, idx);
      const cur = m?.currentA ?? 0;
      const pow = m?.powerW ?? 0;

      // (a) Compare against other connected active MPPTs on the same inverter
      const peerCurrents = r.mppts
        .filter(
          (other) =>
            other.index !== idx &&
            mpptConfigs[other.index]?.connected !== false &&
            (other.currentA ?? 0) >= cfg.minActiveCurrentA
        )
        .map((other) => other.currentA as number);

      let maxPct = 0;
      let source: "peers" | "history" | "siblings" | "none" = "none";

      if (peerCurrents.length > 0) {
        const peerMed = median(peerCurrents);
        if (peerMed > 0 && cur < peerMed) {
          const pct = ((peerMed - cur) / peerMed) * 100;
          if (pct > maxPct) {
            maxPct = pct;
            source = "peers";
          }
        }
      }

      // (b) Compare against own historical current share
      const expectedShare = baseline.expectedShareByMppt.get(idx);
      const totalCurrent = r.mppts.reduce(
        (sum, other) =>
          mpptConfigs[other.index]?.connected === false
            ? sum
            : sum + Math.max(0, other.currentA ?? 0),
        0
      );
      if (expectedShare && expectedShare > 0.05 && totalCurrent > 0) {
        const actualShare = cur / totalCurrent;
        if (actualShare < expectedShare) {
          const pct = ((expectedShare - actualShare) / expectedShare) * 100;
          if (pct > maxPct) {
            maxPct = pct;
            source = "history";
          }
        }
      }

      // (c) Compare against sibling inverters of the same plant (when single-MPPT or uniform drop)
      if (siblingMedianW && siblingMedianW > 0 && r.mppts.length === 1 && pow > 0) {
        if (pow < siblingMedianW) {
          const pct = ((siblingMedianW - pow) / siblingMedianW) * 100;
          if (pct > maxPct) {
            maxPct = pct;
            source = "siblings";
          }
        }
      }

      return { pct: maxPct, source };
    };

    const cycleDevs = windowSlice.map(computeCycleDeviation);
    const allDeviating =
      hasEnoughCycles &&
      cycleDevs.every((d) => d.pct >= cfg.warningDeviationPct);

    if (allDeviating && !openDev) {
      const latestDev = cycleDevs[0];
      const severity: AlertSeverity =
        latestDev.pct >= cfg.criticalDeviationPct ? "alta" : "media";
      toOpen.push({
        kind: "open",
        type: "string_deviation",
        severity,
        plantId: input.plant.id,
        notifyAudience: "team_only",
        data: {
          deviceId: input.deviceId,
          deviceLabel: input.deviceLabel,
          mpptIndex: idx,
          deviationPct: Number(latestDev.pct.toFixed(1)),
          comparison: latestDev.source,
          currentA: latestCurrent,
          voltageV: latestMppt?.voltageV ?? null,
        },
      });
    } else if (
      openDev &&
      cycleDevs[0].pct < cfg.warningDeviationPct * 0.7
    ) {
      toResolve.push({
        kind: "resolve",
        type: "string_deviation",
        alertId: openDev.id,
        plantId: input.plant.id,
        notifyRecovery: false,
        notifyAudience: "team_only",
        data: {
          deviceId: input.deviceId,
          deviceLabel: input.deviceLabel,
          mpptIndex: idx,
          deviationPct: Number(cycleDevs[0].pct.toFixed(1)),
        },
      });
    }
  }

  return { toOpen, toResolve };
}
