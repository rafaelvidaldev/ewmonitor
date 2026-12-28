import { describe, expect, it } from "vitest";
import { evaluateAlerts, evaluateCommunicationAlert } from "../alerts/rules.js";
import { evaluateRegional } from "../alerts/regional.js";
import { resolveAlertDeliveryPolicy } from "../alerts/policy.js";
import type { NormalizedReading, OpenAlert, PlantContext } from "../types.js";

const now = new Date("2026-12-09T14:00:00-03:00");
const plant: PlantContext = {id: "a", tenantId: "t", name: "Test", kind: "hybrid", hasBattery: true, city: "Videira", timezone: "America/Sao_Paulo"};
function reading(minutesAgo: number, overrides: Partial<NormalizedReading> = {}): NormalizedReading {
  return {providerPlantId: "p", ts: new Date(now.getTime() - minutesAgo * 60_000),
    pvW: 2500, loadW: 1600, gridW: -900, batteryW: 1000, batterySoc: 80,
    gridVoltageV: 220, workMode: "normal", gridStatus: "on", raw: {}, ...overrides};
}
const outage = {workMode: "backup", gridStatus: "off"} as const;
const evaluate = (recentReadings: NormalizedReading[], openAlerts: OpenAlert[] = []) =>
  evaluateAlerts({plant, recentReadings, openAlerts, now});
const open = (type: OpenAlert["type"], openedMinutesAgo = 30): OpenAlert => ({
  id: type, type, severity: "alta", status: "aberto", openedAt: reading(openedMinutesAgo).ts,
});

describe("alert evidence — industrial validity", () => {
  it("does not assert an electrical failure from stale, future or reception-only data", () => {
    for (const readings of [
      [reading(31, outage), reading(36, outage)],
      [reading(-1, outage), reading(-2, outage)],
      [reading(1, {...outage, raw: {_ew_timestamp_source: "received"}}), reading(6, outage)],
      [reading(1, {...outage, raw: {_ew_timestamp_source: "unknown"}}), reading(6, outage)],
    ]) {
      expect(evaluate(readings).toOpen.filter(a => a.type === "grid_outage")).toEqual([]);
      expect(evaluate(readings, [open("inverter_fault"), open("low_battery_backup")]).toResolve).toEqual([]);
    }
  });

  it("does not treat duplicates, conflicting duplicate timestamps, gaps or unknown interleaved states as consecutive", () => {
    const scenarios = [
      [reading(1, outage), reading(1, outage)],
      [reading(1, outage), reading(1), reading(6, outage)],
      [reading(1, outage), reading(15, outage)],
      [reading(1, outage), reading(3, {workMode: "unknown", gridStatus: "unknown"}), reading(6, outage)],
      [reading(1, {workMode: "offline", gridStatus: "off"}), reading(6, outage)],
      [reading(1, {workMode: "backup", gridStatus: "on"}), reading(6, outage)],
    ];
    for (const readings of scenarios) expect(evaluate(readings).toOpen.find(a => a.type === "grid_outage")).toBeUndefined();
    expect(evaluate([reading(6, outage), reading(1, outage)]).toOpen.find(a => a.type === "grid_outage")).toBeDefined();
  });

  it("requires recovery evidence after the incident's opening, not a single normal sample or offline state", () => {
    const active = [open("grid_outage", 10), open("inverter_fault", 10), open("low_battery_backup", 10)];
    expect(evaluate([reading(1)], active).toResolve).toEqual([]);
    expect(evaluate([reading(11), reading(16)], active).toResolve).toEqual([]);
    expect(evaluate([reading(1, {workMode: "offline"}), reading(6, {workMode: "offline"})], active).toResolve).toEqual([]);
    expect(evaluate([reading(1, {workMode: "unknown"}), reading(6, {workMode: "unknown"})], active).toResolve).toEqual([]);
    expect(evaluate([reading(1), reading(6)], active).toResolve).toHaveLength(3);
  });

  it("uses SOC hysteresis and genuine measured zero, not absent or invalid values", () => {
    const low = [reading(1, {...outage, batterySoc: 18}), reading(6, {...outage, batterySoc: 17})];
    expect(evaluate(low).toOpen.some(a => a.type === "low_battery_backup")).toBe(true);
    expect(evaluate(low.map(r => ({...r, batterySoc: -1}))).toOpen.some(a => a.type === "low_battery_backup")).toBe(false);
    const active = [open("low_battery_backup")];
    expect(evaluate(low.map(r => ({...r, batterySoc: 22})), active).toResolve).toEqual([]);
    expect(evaluate(low.map(r => ({...r, batterySoc: 25})), active).toResolve.some(a => a.type === "low_battery_backup")).toBe(true);
    const zeros = [1, 6, 11].map(n => reading(n, {pvW: 0}));
    expect(evaluate(zeros).toOpen.some(a => a.type === "zero_generation")).toBe(true);
    for (const patch of [{pvW: null}, {pvW: -1}, {pvW: NaN}, {workMode: "unknown" as const}]) {
      expect(evaluate(zeros.map(r => ({...r, ...patch}))).toOpen.some(a => a.type === "zero_generation")).toBe(false);
    }
  });

  it("watchdog reports only actual monitoring silence and never interprets it as outage", () => {
    const input = {plant, now, openAlerts: [], recentReadings: []};
    expect(evaluateCommunicationAlert(input).toOpen).toEqual([]); // unknown onboarding time
    expect(evaluateCommunicationAlert({...input, monitoringSince: reading(60).ts}).toOpen.map(a => a.type)).toEqual(["no_communication"]);
    expect(evaluateCommunicationAlert({...input, recentReadings: [reading(35)]}).toOpen.map(a => a.type)).toEqual(["no_communication"]);
    const noComm = [open("no_communication")];
    expect(evaluateCommunicationAlert({...input, openAlerts: noComm, recentReadings: [reading(1, {raw: {_ew_timestamp_source: "received"}})]}).toResolve).toEqual([]);
    expect(evaluateCommunicationAlert({...input, openAlerts: noComm, recentReadings: [reading(1)]}).toResolve.map(a => a.type)).toEqual(["no_communication"]);
  });
});

describe("regional outage — no inference from lack of communication", () => {
  const snapshots = (readings: (NormalizedReading|null)[]) => readings.map((latestReading, i) => ({plantId: `p${i}`, plantName: `Plant ${i}`, latestReading}));
  it("corroborates distinct grid-off plants, not offline or received-at-only plants; merges city case", () => {
    const confirmed = snapshots([reading(1, outage), reading(2, outage), reading(3, outage)]);
    const res = evaluateRegional({now, plantsByCity: {"Videira": confirmed.slice(0, 2), " videira ": confirmed.slice(2)}});
    expect(res.toOpen).toHaveLength(1);
    expect(res.toOpen[0].data.affectedCount).toBe(3);
    expect(evaluateRegional({now, plantsByCity: {"Videira": [confirmed[0], confirmed[0], confirmed[1]]}}).toOpen).toEqual([]);
    expect(evaluateRegional({now, plantsByCity: {"Videira": [...confirmed,{...confirmed[0],latestReading:reading(1)}]}}).toOpen).toEqual([]);
    expect(evaluateRegional({now, plantsByCity: {"Videira": snapshots([reading(1,outage),reading(2,outage),reading(14,outage)])}}).toOpen).toEqual([]);
    expect(evaluateRegional({now, plantsByCity: {"Videira": snapshots([reading(1, outage), reading(2, outage), reading(3, {workMode:"offline", gridStatus:"unknown"})])}}).toOpen).toEqual([]);
    expect(evaluateRegional({now, plantsByCity: {"Videira": snapshots([reading(1, outage), reading(2, outage), reading(3, {...outage, raw:{_ew_timestamp_source:"received"}})])}}).toOpen).toEqual([]);
  });

  it("requires positive recovery of tracked plants, not disappearing/outdated data", () => {
    const existing = [{...open("regional_outage"), city:"Videira", data:{plantIds:["p0","p1","p2"]}}];
    for (const data of [
      snapshots([null, null, null]),
      snapshots([reading(35), reading(35), reading(35)]),
      snapshots([reading(1, {workMode:"offline"}), reading(1, {workMode:"unknown"}), null]),
      [],
    ]) expect(evaluateRegional({now, openRegionalAlerts:existing, plantsByCity:{"Videira":data}}).toResolve).toEqual([]);
    expect(evaluateRegional({now, openRegionalAlerts:existing, plantsByCity:{"Videira":snapshots([reading(1), reading(1), reading(2, outage)])}}).toResolve).toHaveLength(1);
  });
});

describe("tenant alert mode", () => {
  it("preserves active defaults, shadow mode and paused generation/notification", () => {
    expect(resolveAlertDeliveryPolicy()).toEqual({generate:true, sendNotifications:true});
    expect(resolveAlertDeliveryPolicy({generationEnabled:true,notificationsEnabled:false})).toEqual({generate:true, sendNotifications:false});
    expect(resolveAlertDeliveryPolicy({generationEnabled:false,notificationsEnabled:true})).toEqual({generate:false, sendNotifications:false});
  });
});
