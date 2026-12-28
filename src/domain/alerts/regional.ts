import type { AlertEvaluationResult, AlertOpenAction, AlertResolveAction, NormalizedReading, OpenAlert } from "../types.js";
import { mergeAlertParams, type PartialAlertRuleParams } from "./params.js";
import { DEFAULT_FRESHNESS_MINUTES, isFreshMeasurement, isGridOutageReading, isGridRestoredReading } from "./evidence.js";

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

function cityKey(city: string): string {
  return city.trim().toLocaleLowerCase("pt-BR");
}

/** A regional event requires concurrent explicit grid-off/backup evidence from
 * distinct plants. Offline, stale, and unknown data are neither outage
 * evidence nor recovery evidence. */
export function evaluateRegional(input: EvaluateRegionalInput): AlertEvaluationResult {
  const { minAffectedPlants, windowMinutes, severity } = mergeAlertParams(input.params).regionalOutage;
  const { plantsByCity, now } = input;
  const existing = input.openRegionalAlerts ?? [];
  // A window describes how close outage reports must be, and cannot extend
  // the validity of a reading that's already stale in the monitored UI.
  const freshnessMinutes = Math.min(windowMinutes, DEFAULT_FRESHNESS_MINUTES);
  const groups = new Map<string, { name: string; plants: Map<string, RegionalPlantSnapshot[]> }>();
  const toOpen: AlertOpenAction[] = [];
  const toResolve: AlertResolveAction[] = [];

  for (const [city, plants] of Object.entries(plantsByCity)) {
    const key = cityKey(city);
    if (!key) continue;
    const group = groups.get(key) ?? { name: city.trim(), plants: new Map() };
    for (const plant of plants) {
      if (!plant.plantId) continue;
      const observations = group.plants.get(plant.plantId) ?? [];
      observations.push(plant);
      group.plants.set(plant.plantId, observations);
    }
    groups.set(key, group);
  }

  for (const [key, group] of groups) {
    const plants = [...group.plants.values()].map((observations): RegionalPlantSnapshot => {
      const sorted = observations.filter(o => o.latestReading && Number.isFinite(o.latestReading.ts.getTime()))
        .sort((a,b) => b.latestReading!.ts.getTime() - a.latestReading!.ts.getTime());
      const newest = sorted[0];
      if (!newest || !newest.latestReading) return { ...observations[0], latestReading: null };
      const state = (r: NormalizedReading) =>
        !isFreshMeasurement(r, now, freshnessMinutes) ? "unknown" :
          isGridOutageReading(r) ? "off" : isGridRestoredReading(r) ? "on" : "unknown";
      // Conflicting observations of one plant at the same timestamp cannot
      // act as corroborating evidence, even when supplier city aliases collide.
      const latestState = state(newest.latestReading);
      const conflict = sorted.some(o => o.latestReading!.ts.getTime() === newest.latestReading!.ts.getTime() &&
        state(o.latestReading!) !== latestState);
      return conflict ? { ...newest, latestReading: null } : newest;
    });
    const affected = plants.filter((p) => p.latestReading &&
      isFreshMeasurement(p.latestReading, now, freshnessMinutes) && isGridOutageReading(p.latestReading));
    const open = existing.find((a) => a.type === "regional_outage" &&
      cityKey(a.city ?? String(a.data?.city ?? "")) === key);
    if (!open && affected.length >= minAffectedPlants) {
      toOpen.push({
        kind: "open", type: "regional_outage", severity, city: group.name, notifyAudience: "team_only",
        data: { city: group.name, affectedCount: affected.length, windowMinutes,
          evidence: "grid_outage_confirmed", plantIds: affected.map((p) => p.plantId),
          plantNames: affected.map((p) => p.plantName) },
      });
    } else if (open && affected.length < minAffectedPlants) {
      const healthy = new Set(plants.filter((p) => p.latestReading &&
        p.latestReading.ts > open.openedAt &&
        isFreshMeasurement(p.latestReading, now, freshnessMinutes) && isGridRestoredReading(p.latestReading))
        .map((p) => p.plantId));
      const tracked = Array.isArray(open.data?.plantIds) && open.data.plantIds.length > 0
        ? new Set(open.data.plantIds.filter((id): id is string => typeof id === "string"))
        : new Set(plants.map((p) => p.plantId)); // Legacy incident: require evidence across the known city.
      const possiblyStillAffected = new Set(affected.map((p) => p.plantId));
      let confirmedRecoveryCount = 0;
      for (const id of tracked) {
        if (healthy.has(id)) confirmedRecoveryCount++;
        else possiblyStillAffected.add(id);
      }
      // Do not "resolve" because previously affected plants vanished, the
      // vendor went offline, or their evidence aged out.
      if (confirmedRecoveryCount > 0 && possiblyStillAffected.size < minAffectedPlants) {
        toResolve.push({
          kind: "resolve", type: "regional_outage", alertId: open.id, city: group.name,
          notifyRecovery: true, notifyAudience: "team_only",
          data: { city: group.name, remainingAffectedCount: affected.length, confirmedRecoveryCount },
        });
      }
    }
  }
  return { toOpen, toResolve };
}
