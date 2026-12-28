import { describe,it,expect } from "vitest";
import {extractElectricalQuantities,deviceElectricalSnapshot} from "../electrical-phase.js";
describe("electrical phase measurements",()=>{
  it("keeps reported phase-neutral and phase-phase Huawei quantities separate, including zero",()=>{
    const r=extractElectricalQuantities("huawei",{dataItemMap:{a_u:220,b_u:0,ab_u:380,bc_u:"invalid",a_i:12}});
    expect(r).toEqual([
      {conductor:"R",quantity:"voltage",reference:"phase-neutral",unit:"V",value:220},
      {conductor:"S",quantity:"voltage",reference:"phase-neutral",unit:"V",value:0},
      {conductor:"RS",quantity:"voltage",reference:"phase-phase",unit:"V",value:380},
    ]);
  });
  it("only accepts explicit unit and matched channel, never invents N or PE or missing phase",()=>{
    const r=extractElectricalQuantities("foxess",{datas:[
      {variable:"RVolt",unit:"V",value:"221.5"},{variable:"RCurrent",unit:"A",value:0},
      {variable:"SVolt",unit:"kV",value:0.222},{variable:"TCurrent",unit:"A",value:null},
      {variable:"NCurrent",unit:"A",value:15},
    ]});
    expect(r).toEqual([
      {conductor:"R",quantity:"voltage",reference:"unconfirmed",unit:"V",value:221.5},
      {conductor:"R",quantity:"current",reference:"not-applicable",unit:"A",value:0},
    ]);
  });
  it("keeps inverter identity and timestamp provenance for Fronius",()=>{
    const now = new Date().toISOString();
    const r=deviceElectricalSnapshot({device_id:"device",ts:now,raw:{_ew_timestamp_source:"received",channels:[
      {channelName:"VoltageB",unit:"V",value:220},{channelName:"CurrentB",unit:"A",value:4},
      {channelName:"VoltageC",unit:"V",value:220},{channelName:"VoltageC",unit:"V",value:221}
    ]}},"fronius");
    expect(r).toMatchObject({deviceId:"device",timestampSource:"received",measuredAt:null,receivedAt:now,recordState:"recent"});
    expect(r.quantities.map(x=>[x.conductor,x.quantity,x.value])).toEqual([["S","voltage",220],["S","current",4]]);
  });
});
