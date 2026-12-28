import type {
  AlertEvaluationResult,
  AlertOpenAction,
  AlertResolveAction,
  AlertType,
  NormalizedReading,
  OpenAlert,
  PlantContext,
} from "../types.js";
import { mergeAlertParams, type PartialAlertRuleParams } from "./params.js";
import {
  consecutiveEvidence,
  hasTelemetry,
  isGridOutageReading,
  isGridRestoredReading,
  isOperatingReading,
  isNonNegativeValue,
  isValidSoc,
  orderValidTimestamps,
  type EvidenceWindow,
} from "./evidence.js";

export interface EvaluateAlertsInput {
  plant: PlantContext;
  recentReadings: NormalizedReading[];
  openAlerts: OpenAlert[];
  now: Date;
  params?: PartialAlertRuleParams;
  /** Optional provider-specific acquisition tolerance. */
  evidenceWindow?: EvidenceWindow;
  /** Observed start of monitoring, for a plant with no data yet. */
  monitoringSince?: Date | null;
}

export function getLocalMinutesOfDay(date: Date, timeZone: string): number {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false });
  } catch {
    // An invalid timezone must not break every plant evaluation.
    formatter = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hour12: false });
  }
  const parts = formatter.formatToParts(date);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0") % 24;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return hour * 60 + minute;
}

export function isWithinLocalHourWindow(date: Date, timeZone: string, startHour: number, endHour: number): boolean {
  if (!Number.isFinite(date.getTime())) return false;
  const mins = getLocalMinutesOfDay(date, timeZone);
  const start = startHour * 60;
  const end = endHour * 60;
  return start <= end ? mins >= start && mins < end : mins >= start || mins < end;
}

/**
 * Absence of recent telemetry is communication evidence only, not a plant
 * electrical fault. Kept separate so the scheduler/watchdog can evaluate
 * silence even if a manufacturer's acquisition failed.
 */
export function evaluateCommunicationAlert(input: EvaluateAlertsInput): AlertEvaluationResult {
  const params = mergeAlertParams(input.params).noCommunication;
  const { plant, now, openAlerts } = input;
  const tz = plant.timezone || "America/Sao_Paulo";
  const sorted = orderValidTimestamps(input.recentReadings, now);
  const lastTelemetry = sorted.find(hasTelemetry);
  // Receipt time can establish that a vendor responded with data, but it
  // cannot establish a physically recent measurement or corroborate recovery.
  const lastKnown = lastTelemetry?.ts ?? input.monitoringSince ?? null;
  const silenceMinutes = lastKnown && Number.isFinite(lastKnown.getTime()) && lastKnown <= now
    ? (now.getTime() - lastKnown.getTime()) / 60_000 : null;
  const openNoComm = openAlerts.find((a) => a.type === "no_communication");
  const toOpen: AlertOpenAction[] = [];
  const toResolve: AlertResolveAction[] = [];
  if (!openNoComm && silenceMinutes !== null && silenceMinutes >= params.maxSilenceMinutes &&
      isWithinLocalHourWindow(now, tz, params.windowStartHour, params.windowEndHour)) {
    toOpen.push({
      kind: "open", type: "no_communication", severity: params.severity, plantId: plant.id,
      notifyAudience: "customer_and_team", data: {
        lastReadingAt: lastTelemetry?.ts.toISOString() ?? null,
        silenceMinutes: Math.floor(silenceMinutes),
      },
    });
  } else if (openNoComm && consecutiveEvidence(sorted, now, 1,
      (r) => hasTelemetry(r) && r.workMode !== "offline",
      { ...input.evidenceWindow, maxLatestAgeMinutes: Math.min(input.evidenceWindow?.maxLatestAgeMinutes ?? 10, params.maxSilenceMinutes) },
      openNoComm.openedAt).length > 0) {
    toResolve.push({
      kind: "resolve", type: "no_communication", alertId: openNoComm.id, plantId: plant.id,
      notifyRecovery: true, notifyAudience: "customer_and_team",
      data: { lastReadingAt: sorted[0].ts.toISOString() },
    });
  }
  return { toOpen, toResolve };
}

const RECOVERY_SAMPLES = 2;

export function evaluateAlerts(input: EvaluateAlertsInput): AlertEvaluationResult {
  const params = mergeAlertParams(input.params);
  const { plant, openAlerts, now } = input;
  const tz = plant.timezone || "America/Sao_Paulo";
  const sorted = orderValidTimestamps(input.recentReadings, now);
  const findOpen = (type: AlertType): OpenAlert | undefined => openAlerts.find((a) => a.type === type);
  const evidence = (count: number, predicate: (r: NormalizedReading) => boolean, alert?: OpenAlert) =>
    consecutiveEvidence(sorted, now, count, predicate, input.evidenceWindow, alert?.openedAt);
  const toOpen: AlertOpenAction[] = [];
  const toResolve: AlertResolveAction[] = [];

  // A hybrid grid-outage event and its recovery both require positive,
  // distinct, contiguous, recent electrical evidence.
  if (plant.kind === "hybrid") {
    const open = findOpen("grid_outage");
    const needed = params.gridOutage.consecutiveReadings;
    const outage = evidence(needed, isGridOutageReading)[0];
    if (!open && outage) {
      toOpen.push({
        kind: "open", type: "grid_outage", severity: params.gridOutage.severity, plantId: plant.id,
        notifyAudience: "customer_and_team", data: {
          batterySoc: isValidSoc(outage.batterySoc) ? outage.batterySoc : null,
          gridStatus: outage.gridStatus, workMode: outage.workMode,
          consecutiveReadings: needed, lastReadingAt: outage.ts.toISOString(),
        },
      });
    }
    const restored = open ? evidence(RECOVERY_SAMPLES, isGridRestoredReading, open)[0] : undefined;
    if (open && restored) {
      toResolve.push({
        kind: "resolve", type: "grid_outage", alertId: open.id, plantId: plant.id,
        notifyRecovery: true, notifyAudience: "customer_and_team",
        data: { batterySoc: isValidSoc(restored.batterySoc) ? restored.batterySoc : null,
          gridStatus: restored.gridStatus, workMode: restored.workMode },
      });
    }
  }

  if (plant.kind === "hybrid" || plant.hasBattery) {
    const open = findOpen("low_battery_backup");
    const threshold = params.lowBatteryBackup.socThresholdPct;
    const low = evidence(2, (r) => isGridOutageReading(r) &&
      isValidSoc(r.batterySoc) && r.batterySoc < threshold)[0];
    if (!open && low) {
      toOpen.push({
        kind: "open", type: "low_battery_backup", severity: params.lowBatteryBackup.severity,
        plantId: plant.id, notifyAudience: "customer_and_team",
        data: { batterySoc: low.batterySoc, thresholdPct: threshold, consecutiveReadings: 2 },
      });
    }
    // Hysteresis prevents SOC hovering around the threshold from
    // generating and resolving the same alert every cycle.
    const recoverySoc = Math.min(100, threshold + 5);
    const restored = open ? evidence(RECOVERY_SAMPLES, (r) =>
      isGridRestoredReading(r) || (isGridOutageReading(r) &&
        isValidSoc(r.batterySoc) && r.batterySoc >= recoverySoc), open)[0] : undefined;
    if (open && restored) {
      toResolve.push({
        kind: "resolve", type: "low_battery_backup", alertId: open.id, plantId: plant.id,
        notifyRecovery: false, notifyAudience: "customer_and_team",
        data: { batterySoc: isValidSoc(restored.batterySoc) ? restored.batterySoc : null,
          backupActive: isGridOutageReading(restored) },
      });
    }
  }

  {
    const comm = evaluateCommunicationAlert(input);
    toOpen.push(...comm.toOpen);
    toResolve.push(...comm.toResolve);
  }

  {
    const open = findOpen("inverter_fault");
    const fault = evidence(2, (r) => r.workMode === "fault")[0];
    if (!open && fault) {
      toOpen.push({
        kind: "open", type: "inverter_fault", severity: params.inverterFault.severity, plantId: plant.id,
        notifyAudience: "customer_and_team", data: { workMode: fault.workMode, ts: fault.ts.toISOString(), consecutiveReadings: 2 },
      });
    }
    const restored = open ? evidence(RECOVERY_SAMPLES, isOperatingReading, open)[0] : undefined;
    if (open && restored) {
      toResolve.push({
        kind: "resolve", type: "inverter_fault", alertId: open.id, plantId: plant.id,
        notifyRecovery: true, notifyAudience: "customer_and_team",
        data: { workMode: restored.workMode, ts: restored.ts.toISOString() },
      });
    }
  }

  {
    const open = findOpen("zero_generation");
    const p = params.zeroGeneration;
    const solarWindow = (date: Date) => isWithinLocalHourWindow(date, tz, p.windowStartHour, p.windowEndHour);
    // An unknown/offline state or grid outage cannot establish that a plant
    // was expected to generate. Null and genuine 0 W are intentionally distinct.
    const zero = solarWindow(now) ? evidence(p.consecutiveReadings, (r) =>
      r.workMode === "normal" && r.gridStatus !== "off" &&
      isNonNegativeValue(r.pvW) && r.pvW <= p.maxPvW && solarWindow(r.ts))[0] : undefined;
    if (!open && zero) {
      toOpen.push({
        kind: "open", type: "zero_generation", severity: p.severity, plantId: plant.id,
        notifyAudience: "customer_and_team", data: { consecutiveReadings: p.consecutiveReadings, pvW: zero.pvW },
      });
    }
    const recoveryW = p.maxPvW + Math.max(10, Math.abs(p.maxPvW) * 0.1);
    const restored = open ? evidence(RECOVERY_SAMPLES, (r) => isOperatingReading(r) &&
      isNonNegativeValue(r.pvW) && r.pvW >= recoveryW, open)[0] : undefined;
    if (open && restored) {
      toResolve.push({
        kind: "resolve", type: "zero_generation", alertId: open.id, plantId: plant.id,
        notifyRecovery: false, notifyAudience: "customer_and_team", data: { pvW: restored.pvW },
      });
    }
  }

  return { toOpen, toResolve };
}
