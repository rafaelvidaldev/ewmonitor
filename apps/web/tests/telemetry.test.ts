import { describe, expect, it } from "vitest";
import { finiteNumber, formatKw, getFreshness, getPlantStatusMeta, metric, percent, segmentPoints } from "../src/lib/telemetry";
import { monthlyEnergy, monthlyCsv } from "../src/lib/monthly-energy";

describe("presentation telemetry", () => {
  it("separates zero from missing, blank and invalid numbers",()=>{
    for (const value of [null,undefined,""," ", "bad","Infinity"]) expect(finiteNumber(value)).toBeNull();
    expect(formatKw("0")).toBe("0,00 kW");
    expect(formatKw(null)).toBe("—");
    expect(formatKw("-4")).toBe("—");
    expect(metric(percent("101"),"%",0)).toBe("—");
    expect(percent(0)).toBe(0);
  });
  it("marks stale/future and unknown operational states separately",()=>{
    const now = Date.UTC(2026,0,1,12);
    expect(getFreshness(new Date(now-600_000).toISOString(),now)).toBe("stale");
    expect(getFreshness(new Date(now+900_000).toISOString(),now)).toBe("future");
    expect(getFreshness(null,now)).toBe("missing");
    const plant = {last_ts:new Date(now).toISOString(),work_mode:"unknown",grid_status:"unknown",has_battery:false};
    expect(getPlantStatusMeta(plant,now).key).toBe("none");
    expect(getPlantStatusMeta({...plant,work_mode:"offline",grid_status:"off"},now).key).toBe("offline");
    expect(getPlantStatusMeta({...plant,work_mode:"normal",telemetry:{schemaVersion:2,recordedAt:plant.last_ts,measuredAt:null,receivedAt:plant.last_ts,timestampSource:"received",recordState:"recent",operational:{current:false,workMode:"normal",gridStatus:"on"}}},now).label).toBe("Registro recebido");
  });
  it("breaks chart segments at explicit null or long gaps",()=>{
    const pts = [0,5,10,15,60].map((x,i)=>({ts:new Date(x*60_000),value:i===1?null:i===0?0:3}));
    expect(segmentPoints(pts,0,4e6,35*60_000).map(p=>[p.value,p.segment])).toEqual([[0,0],[3,1],[3,1],[3,2]]);
  });
  it("monthly export excludes current partial day, accounts coverage and leaves missing CSV fields blank",()=>{
    const report=monthlyEnergy([{day:"2026-01-02",generated_kwh:"0",exported_kwh:"3"},{day:"2026-01-31",generated_kwh:"9"},{day:"2026-02-01",generated_kwh:"99"}],new Date("2026-02-01T15:00Z"),"America/Sao_Paulo");
    expect(report.records).toHaveLength(30);
    expect(report.start).toBe("2026-01-02");
    expect(report.end).toBe("2026-01-31");
    expect(report.summaries[0]).toMatchObject({total:9,coverage:2});
    expect(report.summaries[1]).toMatchObject({total:null,coverage:0});
    expect(monthlyCsv(report.records)).toContain("2026-01-02;0;;3;");
    expect(monthlyCsv(report.records)).not.toContain("2026-02-01");
  });
});
