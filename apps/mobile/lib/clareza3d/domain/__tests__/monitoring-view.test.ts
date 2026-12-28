import { describe, expect, it } from "vitest";
import { chartSegments, completeFlow, dayChartPoints, energyNumber, latestReading, periodRows, plantClock, readingNumber, resolveSelectedPlantId, sumKnown } from "../monitoring-view";

describe("mobile data truth", () => {
  it("preserves actual zero but does not turn absent or invalid values into zero", () => {
    expect([null, undefined, "", "  ", "NaN", Infinity].map(readingNumber)).toEqual(Array(6).fill(null));
    expect(readingNumber("0")).toBe(0);
    expect(energyNumber(-1)).toBeNull();
    expect(energyNumber("0")).toBe(0);
    expect(sumKnown([null, ""], x => x)).toEqual({ value: null, count: 0, total: 2 });
    expect(sumKnown([null, "0", "1.5"], x => x)).toEqual({ value: 1.5, count: 2, total: 3 });
  });
  it("selects plant by UUID rather than by list position", () => {
    const plants = [{id:"a"}, {id:"b"}, {id:"c"}];
    expect(resolveSelectedPlantId(plants, "b")).toBe("b");
    expect(resolveSelectedPlantId([...plants].reverse(), "b")).toBe("b");
    expect(resolveSelectedPlantId([{id:"c"}], "b")).toBe("c");
    expect(resolveSelectedPlantId([], "b")).toBeNull();
  });
  it("uses plant timezone for dates, retaining real zero and explicit gaps", () => {
    const timestamp = "2026-12-29T02:30:00Z";
    expect(plantClock(new Date(timestamp), "America/Sao_Paulo")).toEqual({day:"2026-12-28",hour:23.5});
    const points = dayChartPoints([
      {ts:timestamp, pv_w:"0",load_w:null},
      {ts:"2026-12-29T03:01:00Z",pv_w:"100",load_w:"100"},
      {ts:"2026-12-29T02:35:00Z",pv_w:null,load_w:"0"},
      {ts:"2026-12-29T02:40:00Z",pv_w:"2000",load_w:"bad"},
    ], "2026-12-28", "America/Sao_Paulo");
    expect(points.map(p => [p.pvKw, p.loadKw])).toEqual([[0,null],[null,0],[2,null]]);
    expect(chartSegments(points, "pvKw").map(s => s.map(p => p.value))).toEqual([[0],[2]]);
  });
  it("breaks curves on long gaps independently for each metric", () => {
    const p = [{hour:1,pvKw:0,loadKw:1},{hour:1+5/60,pvKw:2,loadKw:null},{hour:2,pvKw:3,loadKw:4}];
    expect(chartSegments(p,"pvKw").map(s => s.map(v => v.value))).toEqual([[0,2],[3]]);
    expect(chartSegments(p,"loadKw").map(s => s.map(v => v.value))).toEqual([[1],[4]]);
  });
  it("uses only rows for the chosen period and does not infer hybrid autoconsumption", () => {
    const rows = [
      {day:"2026-12-27",generated_kwh:"999",exported_kwh:"1",imported_kwh:"2",consumed_kwh:null},
      {day:"2026-12-28",generated_kwh:"10",exported_kwh:"0",imported_kwh:"0",consumed_kwh:null},
    ];
    const day = periodRows(rows, "day", "2026-12-28");
    expect(periodRows([{...rows[1], day:"2026-12-28T00:00:00.000Z"}], "day", "2026-12-28")).toEqual(day);
    expect(completeFlow(day,false)).toEqual({selfUsed:10,exp:0,imp:0});
    expect(completeFlow(day,true)).toEqual({selfUsed:null,exp:0,imp:0});
    expect(completeFlow([{...day[0], exported_kwh:null}],false)).toEqual({selfUsed:null,exp:null,imp:0});
  });
  it("does not mistake an out-of-order response for the latest device reading", () => {
    const latest = {ts:"2026-12-28T10:00:00Z",value:5};
    expect(latestReading([latest, {ts:"2026-12-28T09:00:00Z",value:1},{ts:"bad",value:4}])).toEqual(latest);
  });
});

import { reportedPvW, telemetryFreshness, type MobileTelemetryV2 } from "../telemetry-view";
import { adaptApiPlantToSnapshot } from "../adapters";
describe("additive telemetry v2", () => {
  const metric = (value: number | null, unit = "W") => ({ value, unit, quality: value === null ? "missing" as const : "reported" as const });
  const telemetry: MobileTelemetryV2 = {
    schemaVersion: 2, recordState:"recent", timestampSource:"received", measuredAt:null,
    receivedAt:"2026-12-28T11:58:00Z",recordedAt:"2026-12-28T11:58:00Z",
    metrics: {photovoltaicPower:metric(0),consumptionPower:metric(20),gridExportPower:metric(50),batteryChargePower:metric(-20),batteryStateOfCharge:metric(85,"%"),gridVoltage:metric(null,"V")},
    operational:{gridStatus:"on",workMode:"normal",current:false}
  };
  it("labels a received record without treating it as a measurement", () => {
    const now = Date.parse("2026-12-28T12:00:00Z");
    expect(telemetryFreshness({telemetry},now)).toMatchObject({state:"fresh",text:"Último recebimento: há 2 min",operationalCurrent:false});
    expect(reportedPvW({telemetry,pv_w:"999"})).toBe(0);
    expect(reportedPvW({telemetry:{...telemetry,metrics:{...telemetry.metrics,photovoltaicPower:metric(null)}},pv_w:"999"})).toBeNull();
  });
  it("does not apply legacy provider sign normalization to canonical v2 flow direction", () => {
    const snapshot=adaptApiPlantToSnapshot({id:"a",name:"A",provider:"foxess",has_battery:true,has_meter:true,telemetry});
    expect(snapshot.gridKw).toBe(0.05);
    expect(snapshot.batteryKw).toBe(-0.02);
  });
});
