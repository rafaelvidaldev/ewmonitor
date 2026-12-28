import {
  mergeAlertParams,
  type PartialAlertRuleParams,
} from "../alerts/params.js";
import { isWithinLocalHourWindow } from "../alerts/rules.js";
import { consecutiveEvidence, hasMeasurementTimestamp, isFreshMeasurement, isNonNegativeValue,
  orderValidTimestamps, type EvidenceWindow } from "../alerts/evidence.js";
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
  evidenceWindow?: EvidenceWindow;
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
  if (isNonNegativeValue(r.acPowerW)) return r.acPowerW;
  if (isNonNegativeValue(r.dcPowerW)) return r.dcPowerW;
  // A partial MPPT sum is not a full inverter power measurement. If measured
  // power is unavailable, fall back only when all reported MPPT powers are valid.
  return r.mppts.length > 0 && r.mppts.every((m) => isNonNegativeValue(m.powerW))
    ? r.mppts.reduce((acc, m) => acc + (m.powerW as number), 0) : 0;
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
  now?: Date;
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

  const seenTimestamps = new Set<number>();
  for (const r of historicalReadings) {
    const ts = r.ts.getTime();
    if (!Number.isFinite(ts) || (params.now && r.ts > params.now) ||
        !hasMeasurementTimestamp(r) || seenTimestamps.has(ts)) continue;
    seenTimestamps.add(ts);
    if (
      !isWithinLocalHourWindow(r.ts, timeZone, windowStartHour, windowEndHour)
    ) {
      continue;
    }
    if (getReadingPowerW(r) < minInverterPowerW) continue;

    const completeCurrents = r.mppts.length > 0 &&
      r.mppts.every((m) => isNonNegativeValue(m.currentA));
    const totalCurrent = completeCurrents
      ? r.mppts.reduce((sum, m) => sum + (m.currentA as number), 0) : 0;

    for (const m of r.mppts) {
      const cur = m.currentA;
      if (isNonNegativeValue(cur) && cur >= minActiveCurrentA) {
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
 * 2. Deviation against proven comparable peer MPPTs and own historical share.
 *    Sibling-inverter comparison requires a separate capacity-aware contract.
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

  const sortedRecent = orderValidTimestamps(input.recentReadings, input.now);
  const qualifies = (r: NormalizedInverterReading) =>
    isWithinLocalHourWindow(r.ts, tz, cfg.windowStartHour, cfg.windowEndHour) &&
    getReadingPowerW(r) >= cfg.minInverterPowerW;
  const latest = sortedRecent[0];
  if (!latest || !isFreshMeasurement(latest, input.now, input.evidenceWindow?.maxLatestAgeMinutes) || !qualifies(latest)) {
    return { toOpen, toResolve };
  }

  // Never filter away a contradictory, missing or low-power cycle: it must
  // break the run of consecutive evidence.
  const evidence = (
    needed: number,
    predicate: (r: NormalizedInverterReading) => boolean,
    open?: OpenAlert,
  ) => consecutiveEvidence(sortedRecent, input.now, needed,
    (r) => qualifies(r) && predicate(r), input.evidenceWindow, open?.openedAt);

  // Learn normal active MPPTs from historical readings
  const baseline = learnActiveMpptBaseline({
    historicalReadings: input.historicalReadings,
    timeZone: tz,
    windowStartHour: cfg.windowStartHour,
    windowEndHour: cfg.windowEndHour,
    minInverterPowerW: cfg.minInverterPowerW,
    minActiveCurrentA: cfg.minActiveCurrentA,
    minBaselineSamples: cfg.minBaselineSamples,
    now: input.now,
  });

  // Candidate MPPTs = union of learned active MPPTs + explicitly connected MPPTs + seen in latest reading
  const candidateSet = new Set<number>([
    ...baseline.activeMppts,
    ...latest.mppts.map((m) => m.index),
  ]);
  for (const [k, v] of Object.entries(mpptConfigs)) {
    if (v.connected) candidateSet.add(Number(k));
  }

  // Absolute power comparisons against sibling inverters are not safe
  // without synchronized samples and proven equivalent installed capacity.

  for (const idx of Array.from(candidateSet).sort((a, b) => a - b)) {
    // Skip inputs explicitly marked as NOT connected (even if voltage > 0 in parallel!)
    if (mpptConfigs[idx]?.connected === false) continue;

    // Only evaluate MPPTs that are either learned as normally active OR explicitly configured as connected
    const isExpectedActive =
      baseline.activeMppts.has(idx) || mpptConfigs[idx]?.connected === true;
    if (!isExpectedActive) continue;

    const latestMppt = findMppt(latest, idx);
    const latestCurrent = latestMppt?.currentA ?? null;

    // --------------------------------------------------------------
    // Check 1: String / MPPT loss (current < minActiveCurrentA for N cycles)
    // --------------------------------------------------------------
    const openLoss = findOpenForMppt("string_loss", idx);
    const allLost = evidence(cfg.consecutiveCycles, (r) => {
      const current = findMppt(r, idx)?.currentA ?? null;
      return isNonNegativeValue(current) && current < cfg.minActiveCurrentA;
    }).length > 0;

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

    const recoveredLoss = openLoss && evidence(2, (r) => {
      const current = findMppt(r, idx)?.currentA ?? null;
      return isNonNegativeValue(current) && current >= cfg.minActiveCurrentA * 1.2;
    }, openLoss).length > 0;
    if (openLoss && recoveredLoss) {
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
    // Check 2: Deviation vs comparable peers or own history
    // --------------------------------------------------------------
    if (allLost || (openLoss && !recoveredLoss)) continue;
    const openDev = findOpenForMppt("string_deviation", idx);

    const computeCycleDeviation = (r: NormalizedInverterReading): {
      pct: number;
      source: "peers" | "history";
    } | null => {
      const cur = findMppt(r, idx)?.currentA ?? null;
      const expectedShare = baseline.expectedShareByMppt.get(idx);
      if (!isNonNegativeValue(cur) || !expectedShare) return null;
      const comparablePeers = r.mppts.filter((other) => {
        const share = baseline.expectedShareByMppt.get(other.index);
        return other.index !== idx && mpptConfigs[other.index]?.connected !== false &&
          !!share && share / expectedShare >= 0.8 && share / expectedShare <= 1.25 &&
          isNonNegativeValue(other.currentA) && other.currentA >= cfg.minActiveCurrentA;
      }).map((other) => other.currentA as number);
      let result: {pct: number; source: "peers" | "history"} | null = null;
      if (comparablePeers.length > 0) {
        const peerMed = median(comparablePeers);
        if (peerMed > 0) result = {pct: Math.max(0, (peerMed - cur) / peerMed * 100), source: "peers"};
      }
      // Share comparison requires a complete set of the known active MPPTs.
      // A missing peer is not a current measurement of zero.
      const activeIds = [...baseline.activeMppts].filter((index) => mpptConfigs[index]?.connected !== false);
      const activeCurrents = activeIds.map((index) => findMppt(r, index)?.currentA ?? null);
      const complete = activeCurrents.length > 0 && activeCurrents.every(isNonNegativeValue);
      const totalCurrent = complete ? activeCurrents.reduce((sum, other) => sum + other, 0) : 0;
      if (expectedShare > 0.05 && totalCurrent > 0) {
        const pct = Math.max(0, (expectedShare - cur / totalCurrent) / expectedShare * 100);
        if (!result || pct > result.pct) result = {pct, source: "history"};
      }
      return result;
    };

    const latestDev = computeCycleDeviation(latest);
    const allDeviating = evidence(cfg.consecutiveCycles, (r) => {
      const deviation = computeCycleDeviation(r);
      return deviation !== null && deviation.pct >= cfg.warningDeviationPct;
    }).length > 0;

    if (allDeviating && !openDev && latestDev) {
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
      openDev && latestDev && evidence(2, (r) => {
        const deviation = computeCycleDeviation(r);
        return deviation !== null && deviation.pct < cfg.warningDeviationPct * 0.7;
      }, openDev).length > 0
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
          deviationPct: Number(latestDev.pct.toFixed(1)),
        },
      });
    }
  }

  return { toOpen, toResolve };
}
