import { describe, expect, it } from "vitest";
import { adaptApiPlantToSnapshot } from "../adapters";
import { deriveScenario, deriveSystemKind } from "../scenario";
import { buildSceneProps } from "../snapshot-to-scene";
import { buildScenarioCopy } from "../texts";
const now = new Date("2026-12-28T12:00:00Z");
const base = {id:"a",name:"Usina",last_ts:now.toISOString(),pv_w:3000,grid_status:"on"};
describe("adaptive plant interface", () => {
  it("pure on-grid renders no phantom battery, meter or export", () => {
    const s = adaptApiPlantToSnapshot({...base,system_type:"on_grid",has_battery:false,battery_soc:0,battery_w:0});
    expect(s.capabilities).toMatchObject({hasBattery:false,hasMeter:false,microinverter:false});
    expect(s.soc).toBeNull(); expect(s.batteryKw).toBeNull(); expect(s.gridKw).toBeNull();
    expect(deriveSystemKind(s)).toBe("ongrid"); expect(s.exportLimited).toBe(false);
    expect(buildSceneProps(s,"sol","dia",now)).toMatchObject({system:"ongrid",soc:null,batteryKw:null,gridKw:null});
  });
  it("shows a detected battery even if stored system type is on-grid", () => {
    const s = adaptApiPlantToSnapshot({...base,system_type:"on_grid",has_battery:true,battery_soc:25});
    expect(s.capabilities.hasBattery).toBe(true); expect(deriveSystemKind(s)).toBe("hibrido");
  });
  it("keeps an unknown export mode separate from measured zero", () => {
    const a = adaptApiPlantToSnapshot({...base,grid_w:0,has_meter:true});
    expect(a.exportLimited).toBe(false);
    const b = adaptApiPlantToSnapshot({...base,grid_w:0,has_meter:true,export_mode:"zero_export"});
    expect(deriveScenario(b, now)).toBe("gridzero");
    expect(buildScenarioCopy("gridzero",b,{now}).title).toBe("Grid zero configurado");
  });
  it("does not claim backup on on-grid outage", () => {
    const s=adaptApiPlantToSnapshot({...base,pv_w:0,grid_status:"off"});
    expect(deriveScenario(s,now)).toBe("queda");
    expect(buildScenarioCopy("queda",s,{now}).subtitle).toContain("não possui bateria");
  });
});
