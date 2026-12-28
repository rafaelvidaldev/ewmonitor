import { nonNegative } from "./telemetry";

export const energyMetrics = [
  ["generated_kwh","Geração"],
  ["consumed_kwh","Consumo"],
  ["exported_kwh","Injeção na rede"],
  ["imported_kwh","Importação da rede"],
] as const;
type EnergyKey = typeof energyMetrics[number][0];
export type DailyEnergy = { day: string } & Partial<Record<EnergyKey, string | number | null>>;
type MonthlyDay = { day: string } & Record<EnergyKey, number | null>;

function todayInZone(now: Date, timezone?: string | null): string {
  const options: Intl.DateTimeFormatOptions = { year:"numeric",month:"2-digit",day:"2-digit",timeZone: timezone || "America/Sao_Paulo" };
  // Invalid legacy timezone must not crash the report.
  let parts: Intl.DateTimeFormatPart[];
  try { parts = new Intl.DateTimeFormat("en-CA", options).formatToParts(now); }
  catch { parts = new Intl.DateTimeFormat("en-CA", {...options,timeZone:"America/Sao_Paulo"}).formatToParts(now); }
  const get = (k:string)=>parts.find(p=>p.type===k)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function monthlyEnergy(days: DailyEnergy[], now = new Date(), timezone?: string | null) {
  const today = todayInZone(now,timezone);
  const anchor = Date.parse(today+"T00:00:00Z");
  const byDate = new Map(days.map(d=>[d.day.slice(0,10),d]));
  const records: MonthlyDay[] = Array.from({length:30},(_,i)=>{
    const day = new Date(anchor-(30-i)*86_400_000).toISOString().slice(0,10);
    const source = byDate.get(day);
    return {day, generated_kwh:nonNegative(source?.generated_kwh),consumed_kwh:nonNegative(source?.consumed_kwh),exported_kwh:nonNegative(source?.exported_kwh),imported_kwh:nonNegative(source?.imported_kwh)};
  });
  const summaries = energyMetrics.map(([key,label])=>{
    const valid = records.flatMap(d=>d[key] === null ? [] : [d[key]!]);
    return { key,label,coverage:valid.length,total:valid.length ? valid.reduce((a,b)=>a+b,0) : null };
  });
  return {records,summaries,start:records[0].day,end:records[29].day};
}
export function monthlyCsv(records: MonthlyDay[]): string {
  return ["data;geracao_kwh;consumo_kwh;injecao_kwh;importacao_kwh", ...records.map(r=>[r.day,...energyMetrics.map(([key])=>r[key]===null ? "" : String(r[key]).replace(".",","))].join(";"))].join("\r\n");
}
