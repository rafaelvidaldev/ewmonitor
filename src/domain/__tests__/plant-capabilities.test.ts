import { describe, expect, it } from "vitest";
import { resolvePlantCapabilities, batteryTelemetryPresent } from "../plant-capabilities.js";

describe("per-plant capabilities", () => {
  it("does not infer battery or grid zero from idle telemetry", () => {
    const c = resolvePlantCapabilities({system_type:"on_grid", battery_soc:0, battery_w:0, grid_w:null, load_w:null});
    expect(c).toEqual({hasBattery:false,hasMeter:false,microinverter:false,exportMode:null, systemType:"on_grid"});
    expect(resolvePlantCapabilities({grid_w:0}).exportMode).toBeNull();
  });
  it("inventory overrides stale on-grid and no-meter defaults", () => {
    expect(resolvePlantCapabilities({system_type:"on_grid",battery_detected:true,meter_detected:true,has_meter:false}))
      .toMatchObject({hasBattery:true,hasMeter:true,systemType:"hybrid"});
  });
  it("accepts positive telemetry evidence but rejects invalid and zero placeholder SOC", () => {
    expect(batteryTelemetryPresent({battery_soc:"0",battery_w:"0"})).toBe(false);
    expect(batteryTelemetryPresent({battery_soc:"101"})).toBe(false);
    expect(batteryTelemetryPresent({battery_soc:"75"})).toBe(true);
    expect(batteryTelemetryPresent({battery_w:"-500"})).toBe(true);
  });
  it("respects explicit meter configuration unless inventory confirms meter", () => {
    expect(resolvePlantCapabilities({has_meter:false,grid_w:100}).hasMeter).toBe(false);
    expect(resolvePlantCapabilities({has_meter:null,grid_w:0}).hasMeter).toBe(true);
  });
  it("keeps microinverter and battery independent from export mode", () => {
    expect(resolvePlantCapabilities({provider:"hoymiles",has_battery:true, export_mode:"zero_export"}))
      .toMatchObject({hasBattery:true,microinverter:true,systemType:"hybrid",exportMode:"zero_export"});
    expect(resolvePlantCapabilities({provider:"hoymiles",export_mode:"invalid"}))
      .toMatchObject({systemType:"micro",exportMode:null});
  });
});
