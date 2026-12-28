import { describe, expect, it } from "vitest";
import { evaluateInverterStrings } from "../diagnostics/string-health.js";
import type {
  NormalizedInverterReading,
  OpenAlert,
  PlantContext,
} from "../types.js";

const PLANT: PlantContext = {
  id: "plant-1",
  tenantId: "tenant-ew",
  name: "Usina Teste Fronius",
  kind: "on_grid",
  hasBattery: false,
  city: "Videira",
  timezone: "America/Sao_Paulo",
};

function invReading(
  iso: string,
  mppts: Array<{ index: number; voltageV: number; currentA: number }>
): NormalizedInverterReading {
  const mapped = mppts.map((m) => ({
    ...m,
    powerW: m.voltageV * m.currentA,
  }));
  const dcPowerW = mapped.reduce((acc, m) => acc + m.powerW, 0);
  return {
    providerPlantId: "pv-1",
    providerDeviceId: "dev-1",
    ts: new Date(iso),
    acPowerW: dcPowerW * 0.97,
    dcPowerW,
    temperatureC: 42,
    efficiencyPct: 97,
    gridVoltageV: 222,
    mppts: mapped,
    raw: {},
  };
}

const HEALTHY_HISTORY: NormalizedInverterReading[] = [
  invReading("2026-12-08T11:00:00-03:00", [
    { index: 1, voltageV: 560, currentA: 7.2 },
    { index: 2, voltageV: 565, currentA: 7.0 },
    { index: 3, voltageV: 550, currentA: 7.1 },
    { index: 4, voltageV: 550, currentA: 0.0 }, // never had current -> unused input with parallel voltage
  ]),
  invReading("2026-12-09T11:00:00-03:00", [
    { index: 1, voltageV: 570, currentA: 8.0 },
    { index: 2, voltageV: 568, currentA: 7.9 },
    { index: 3, voltageV: 565, currentA: 7.8 },
    { index: 4, voltageV: 565, currentA: 0.0 },
  ]),
  invReading("2026-12-10T11:00:00-03:00", [
    { index: 1, voltageV: 560, currentA: 6.8 },
    { index: 2, voltageV: 560, currentA: 6.9 },
    { index: 3, voltageV: 558, currentA: 6.7 },
    { index: 4, voltageV: 558, currentA: 0.0 },
  ]),
];

describe("evaluateInverterStrings — deterministic MPPT/string diagnostics (no AI)", () => {
  const sunnyNow = new Date("2026-12-11T12:15:00-03:00");

  it("learns active MPPTs automatically, detects string loss after 3 consecutive cycles, and ignores unused parallel input", () => {
    const recent = [
      invReading("2026-12-11T12:10:00-03:00", [
        { index: 1, voltageV: 560, currentA: 7.5 },
        { index: 2, voltageV: 560, currentA: 0.0 }, // LOST!
        { index: 3, voltageV: 560, currentA: 7.4 },
        { index: 4, voltageV: 560, currentA: 0.0 }, // unused -> must NOT alert
      ]),
      invReading("2026-12-11T12:05:00-03:00", [
        { index: 1, voltageV: 560, currentA: 7.4 },
        { index: 2, voltageV: 560, currentA: 0.0 },
        { index: 3, voltageV: 560, currentA: 7.3 },
        { index: 4, voltageV: 560, currentA: 0.0 },
      ]),
      invReading("2026-12-11T12:00:00-03:00", [
        { index: 1, voltageV: 560, currentA: 7.2 },
        { index: 2, voltageV: 560, currentA: 0.0 },
        { index: 3, voltageV: 560, currentA: 7.2 },
        { index: 4, voltageV: 560, currentA: 0.0 },
      ]),
    ];

    const res = evaluateInverterStrings({
      plant: PLANT,
      deviceId: "dev-1",
      deviceLabel: "Symo 12.5",
      recentReadings: recent,
      historicalReadings: HEALTHY_HISTORY,
      openAlerts: [],
      now: sunnyNow,
    });

    expect(res.toOpen).toHaveLength(1);
    expect(res.toOpen[0]).toMatchObject({
      type: "string_loss",
      severity: "alta",
      data: { deviceId: "dev-1", mpptIndex: 2 },
    });
  });

  it("resolves alert immediately when MPPT is manually marked as NOT connected (even with parallel voltage)", () => {
    const openAlerts: OpenAlert[] = [
      {
        id: "alert-mppt-2",
        type: "string_loss",
        severity: "alta",
        status: "aberto",
        openedAt: new Date("2026-12-11T12:00:00-03:00"),
        data: { deviceId: "dev-1", mpptIndex: 2 },
      },
    ];

    const recent = [
      invReading("2026-12-11T12:10:00-03:00", [
        { index: 1, voltageV: 560, currentA: 7.5 },
        { index: 2, voltageV: 560, currentA: 0.0 },
        { index: 3, voltageV: 560, currentA: 7.4 },
      ]),
    ];

    const res = evaluateInverterStrings({
      plant: PLANT,
      deviceId: "dev-1",
      deviceLabel: "Symo 12.5",
      recentReadings: recent,
      historicalReadings: HEALTHY_HISTORY,
      mpptConfigs: { 2: { connected: false } },
      openAlerts,
      now: sunnyNow,
    });

    expect(res.toOpen).toHaveLength(0);
    expect(res.toResolve).toHaveLength(1);
    expect(res.toResolve[0]).toMatchObject({
      type: "string_loss",
      alertId: "alert-mppt-2",
      data: { mpptIndex: 2, reason: "marked_disconnected" },
    });
  });

  it("detects string deviation vs peer MPPTs and ignores low-power / nighttime readings", () => {
    const recentDegraded = [
      invReading("2026-12-11T12:10:00-03:00", [
        { index: 1, voltageV: 560, currentA: 8.0 },
        { index: 2, voltageV: 560, currentA: 4.5 }, // ~44% below peers -> media
        { index: 3, voltageV: 560, currentA: 8.0 },
      ]),
      invReading("2026-12-11T12:05:00-03:00", [
        { index: 1, voltageV: 560, currentA: 8.0 },
        { index: 2, voltageV: 560, currentA: 4.4 },
        { index: 3, voltageV: 560, currentA: 8.0 },
      ]),
      invReading("2026-12-11T12:00:00-03:00", [
        { index: 1, voltageV: 560, currentA: 8.0 },
        { index: 2, voltageV: 560, currentA: 4.6 },
        { index: 3, voltageV: 560, currentA: 8.0 },
      ]),
    ];

    const res = evaluateInverterStrings({
      plant: PLANT,
      deviceId: "dev-1",
      deviceLabel: "Symo 12.5",
      recentReadings: recentDegraded,
      historicalReadings: HEALTHY_HISTORY,
      openAlerts: [],
      now: sunnyNow,
    });

    expect(res.toOpen).toHaveLength(1);
    expect(res.toOpen[0]).toMatchObject({
      type: "string_deviation",
      severity: "media",
      data: { mpptIndex: 2, comparison: "peers" },
    });

    // Nighttime (19:00) -> MUST NOT alert
    const nightRes = evaluateInverterStrings({
      plant: PLANT,
      deviceId: "dev-1",
      deviceLabel: "Symo 12.5",
      recentReadings: recentDegraded,
      historicalReadings: HEALTHY_HISTORY,
      openAlerts: [],
      now: new Date("2026-12-11T19:00:00-03:00"),
    });
    expect(nightRes.toOpen).toHaveLength(0);
  });
});

describe("MPPT telemetry quality", () => {
  const now = new Date("2026-12-11T12:15:00-03:00");
  const lost = [
    invReading("2026-12-11T12:10:00-03:00", [{index:1, voltageV:560, currentA:8},{index:2, voltageV:560, currentA:0}]),
    invReading("2026-12-11T12:05:00-03:00", [{index:1, voltageV:560, currentA:8},{index:2, voltageV:560, currentA:0}]),
    invReading("2026-12-11T12:00:00-03:00", [{index:1, voltageV:560, currentA:8},{index:2, voltageV:560, currentA:0}]),
  ];
  const evaluate = (recentReadings:NormalizedInverterReading[], openAlerts:OpenAlert[] = [], historicalReadings = HEALTHY_HISTORY) =>
    evaluateInverterStrings({plant:PLANT,deviceId:"dev-1",deviceLabel:"Test",recentReadings, historicalReadings, openAlerts,now});
  it("does not treat null/missing MPPT current as measured zero or skip unknown samples", () => {
    const withNull = {...lost[1],mppts:lost[1].mppts.map(m=>m.index===2?{...m,currentA:null}:m)};
    const withAbsent = {...lost[1],mppts:lost[1].mppts.filter(m=>m.index!==2)};
    expect(evaluate([lost[0],withNull,lost[2]]).toOpen).toEqual([]);
    expect(evaluate([lost[0],withAbsent,lost[2]]).toOpen).toEqual([]);
    expect(evaluate(lost).toOpen.some(a=>a.type==="string_loss")).toBe(true);
  });
  it("rejects stale, receipt-only, duplicate and gapped electrical samples", () => {
    const scenarios = [
      lost.map(r=>({...r,ts:new Date(r.ts.getTime()-30*60_000)})),
      [{...lost[0],raw:{_ew_timestamp_source:"received"}},lost[1],lost[2]],
      [lost[0],lost[0],lost[0]],
      [lost[0],{...lost[1],ts:new Date("2026-12-11T11:50:00-03:00")}, {...lost[2],ts:new Date("2026-12-11T11:45:00-03:00")}],
    ];
    for (const readings of scenarios) expect(evaluate(readings).toOpen).toEqual([]);
  });
  it("does not recover a deviation without a usable comparison reference", () => {
    const healthy = lost.map(r=>({...r,mppts:[{index:2,voltageV:560,currentA:8,powerW:4480}]}));
    const active:OpenAlert[] = [{id:"dev-alert",type:"string_deviation",severity:"media",status:"aberto",
      openedAt:new Date("2026-12-11T11:55:00-03:00"),data:{deviceId:"dev-1",mpptIndex:2}}];
    expect(evaluate(healthy,active).toResolve).toEqual([]);
    expect(evaluate(healthy,active,[]).toResolve).toEqual([]);
  });
  it("does not recover string loss on one cycle or at the threshold; two fresh samples above hysteresis do", () => {
    const active:OpenAlert[] = [{id:"loss-alert",type:"string_loss",severity:"alta",status:"aberto",
      openedAt:new Date("2026-12-11T11:55:00-03:00"),data:{deviceId:"dev-1",mpptIndex:2}}];
    const healthy = lost.map(r=>({...r,mppts:r.mppts.map(m=>m.index===2?{...m,currentA:7,powerW:3920}:m)}));
    expect(evaluate(healthy.slice(0,1),active).toResolve).toEqual([]);
    expect(evaluate(healthy.map(r=>({...r,mppts:r.mppts.map(m=>m.index===2?{...m,currentA:0.51}:m)})),active).toResolve).toEqual([]);
    expect(evaluate(healthy,active).toResolve.some(a=>a.type==="string_loss")).toBe(true);
  });
});
