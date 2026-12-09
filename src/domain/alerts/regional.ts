import type {
  AlertEvaluationResult,
  AlertOpenAction,
  AlertResolveAction,
  NormalizedReading,
  OpenAlert,
} from "../types.js";
import {
  mergeAlertParams,
  type PartialAlertRuleParams,
} from "./params.js";

export interface RegionalPlantSnapshot {
  plantId: string;
  plantName: string;
  latestReading: NormalizedReading | null;
}

export interface EvaluateRegionalInput {
  plantsByCity: Record<string, RegionalPlantSnapshot[]>;
  openRegionalAlerts?: OpenAlert[];
  now: Date;
  params?: PartialAlertRuleParams;
}

function isAffectedInWindow(
  snapshot: RegionalPlantSnapshot,
  now: Date,
  windowMinutes: number
): boolean {
  const r = snapshot.latestReading;
  if (!r) return false;

  const ageMs = now.getTime() - r.ts.getTime();
  if (ageMs < 0 || ageMs > windowMinutes * 60_000) return false;

  return (
    r.workMode === "backup" ||
    r.workMode === "offline" ||
    r.gridStatus === "off"
  );
}

export function evaluateRegional(
  input: EvaluateRegionalInput
): AlertEvaluationResult {
  const params = mergeAlertParams(input.params);
  const { plantsByCity, now } = input;
  const openRegionalAlerts = input.openRegionalAlerts ?? [];

  const toOpen: AlertOpenAction[] = [];
  const toResolve: AlertResolveAction[] = [];

  const { minAffectedPlants, windowMinutes, severity } = params.regionalOutage;

  for (const [city, plants] of Object.entries(plantsByCity)) {
    const normalizedCity = city.trim();
    if (!normalizedCity) continue;

    const affected = plants.filter((p) =>
      isAffectedInWindow(p, now, windowMinutes)
    );

    const existingOpen = openRegionalAlerts.find(
      (a) =>
        a.type === "regional_outage" &&
        (a.city ?? String(a.data?.city ?? "")).toLowerCase() ===
          normalizedCity.toLowerCase()
    );

    if (affected.length >= minAffectedPlants && !existingOpen) {
      toOpen.push({
        kind: "open",
        type: "regional_outage",
        severity,
        city: normalizedCity,
        notifyAudience: "team_only",
        data: {
          city: normalizedCity,
          affectedCount: affected.length,
          windowMinutes,
          plantIds: affected.map((p) => p.plantId),
          plantNames: affected.map((p) => p.plantName),
        },
      });
    } else if (affected.length < minAffectedPlants && existingOpen) {
      toResolve.push({
        kind: "resolve",
        type: "regional_outage",
        alertId: existingOpen.id,
        city: normalizedCity,
        notifyRecovery: true,
        notifyAudience: "team_only",
        data: {
          city: normalizedCity,
          remainingAffectedCount: affected.length,
        },
      });
    }
  }

  return { toOpen, toResolve };
}
