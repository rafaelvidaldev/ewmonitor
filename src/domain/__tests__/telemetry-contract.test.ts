import { describe, expect, it } from "vitest";
import { telemetryContractV2, recordState } from "../telemetry-contract.js";
const now = Date.parse("2026-12-28T15:00:00Z");
const at = (ms:number) => new Date(now + ms).toISOString();

describe("telemetry contract v2", () => {
  it("distinguishes unobserved measurement from recent reception and legacy timestamp", () => {
    const r = telemetryContractV2({provider:"foxess",last_ts:at(-1000),raw:{_ew_timestamp_source:"received",_ew_received_at:at(-1000)},pv_w:"0"},now);
    expect(r).toMatchObject({recordedAt:at(-1000),receivedAt:at(-1000),measuredAt:null,timestampSource:"received",recordState:"recent",measurementState:"missing",operational:{current:false}});
    expect(r.metrics.photovoltaicPower).toEqual({value:0,unit:"W",quality:"reported"});
    expect(telemetryContractV2({last_ts:at(0)},now).timestampSource).toBe("unknown");
    expect(telemetryContractV2({last_ts:at(-1000),timestamp_source:"measurement",received_at:at(0)},now).measurementState).toBe("recent");
  });
  it("normalizes known signs, avoids guessing new devices and does not mutate v1", () => {
    const a={provider:"foxess",grid_w:-123,battery_w:-5};
    expect(telemetryContractV2(a).metrics).toMatchObject({gridExportPower:{value:123},batteryChargePower:{value:5}});
    expect(a.grid_w).toBe(-123);
    expect(telemetryContractV2({provider:"huawei",grid_w:42}).metrics.gridExportPower.value).toBe(42);
    expect(telemetryContractV2({provider:"intelbras",grid_w:42}).metrics.gridExportPower).toMatchObject({value:null,quality:"unverified_direction"});
  });
  it("validates zero and rejects empty, impossible and nonnumeric values", () => {
    const r=telemetryContractV2({pv_w:"  ",battery_soc:"101",grid_voltage_v:"invalid",load_w:false,grid_w:"0"});
    expect(r.metrics.photovoltaicPower.quality).toBe("missing");
    expect(r.metrics.batteryStateOfCharge.quality).toBe("invalid");
    expect(r.metrics.gridVoltage).toMatchObject({value:null,reference:"unknown"});
    expect(r.metrics.consumptionPower.quality).toBe("invalid");
    expect(r.metrics.gridExportPower.value).toBe(0);
    expect(recordState(at(-10*60_000),now)).toBe("stale");
    expect(recordState(at(-30*60_000),now)).toBe("offline");
    expect(recordState(at(600_000),now)).toBe("missing");
  });
});
