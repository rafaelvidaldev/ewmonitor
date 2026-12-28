import { telemetryContractV2 } from "./telemetry-contract.js";

export type Conductor = "R" | "S" | "T" | "RS" | "ST" | "TR" | "N" | "PE";
export interface ElectricalQuantity {
  conductor: Conductor;
  quantity: "voltage" | "current";
  value: number;
  unit: "V" | "A";
  reference: "phase-neutral" | "phase-phase" | "unconfirmed" | "not-applicable";
}
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}
function number(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value.trim()))) return null;
  const n = Number(value); return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Individual reported quantities only; no averaging across phases or devices.
 * Huawei voltage keys follow the existing mapped dataItemMap contract.
 * Fox ESS and Fronius require explicit units on the actual channel.
 * No synthetic N/PE, no inferred power factor and no conversion of a voltage-reference type.
 */
export function extractElectricalQuantities(provider: unknown, rawValue: unknown): ElectricalQuantity[] {
  const raw = object(rawValue);
  const out: ElectricalQuantity[] = [];
  const add = (conductor: Conductor, quantity: ElectricalQuantity["quantity"], reference: ElectricalQuantity["reference"], value: unknown) => {
    const n = number(value);
    if(n !== null) out.push({conductor,quantity,value:n,unit:quantity==="voltage"?"V":"A",reference});
  };
  if(provider === "huawei") {
    const map = object(raw.dataItemMap);
    for(const [key,conductor] of [["a_u","R"],["b_u","S"],["c_u","T"]] as const)
      add(conductor,"voltage","phase-neutral",map[key]);
    for(const [key,conductor] of [["ab_u","RS"],["bc_u","ST"],["ca_u","TR"]] as const)
      add(conductor,"voltage","phase-phase",map[key]);
    // The current channel/unit needs a verified Huawei response before display.
    return out;
  }
  if(provider !== "foxess" && provider !== "fronius") return out;
  const data = provider === "foxess" ? raw.datas : raw.channels;
  if(!Array.isArray(data)) return out;
  const key = provider === "foxess" ? "variable" : "channelName";
  const read = (name: string, unit: "V"|"A") => {
    const matches = data.map(object).filter(item=>item[key]===name && typeof item.unit === "string" && item.unit.trim().toUpperCase()===unit);
    // Ambiguous duplicate channels are not collapsed or averaged.
    return matches.length===1 ? matches[0].value : null;
  };
  for(const [conductor,phase] of [["R","A"],["S","B"],["T","C"]] as const){
    add(conductor,"voltage","unconfirmed",read(provider==="foxess"?`${conductor}Volt`:`Voltage${phase}`,"V"));
    add(conductor,"current","not-applicable",read(provider==="foxess"?`${conductor}Current`:`Current${phase}`,"A"));
  }
  return out;
}
export function deviceElectricalSnapshot(input: {device_id:string;ts:unknown;raw:unknown}, provider: unknown) {
  const status = telemetryContractV2({ts:input.ts,raw:input.raw,provider});
  return { deviceId:input.device_id, recordedAt:status.recordedAt, measuredAt:status.measuredAt,
    receivedAt:status.receivedAt,timestampSource:status.timestampSource,recordState:status.recordState,
    quantities:extractElectricalQuantities(provider,input.raw) };
}
