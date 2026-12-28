import { useMemo } from "react";
import { monthlyEnergy, monthlyCsv, type DailyEnergy } from "../lib/monthly-energy";
import { metric, nonNegative } from "../lib/telemetry";

export function MonthlyEnergyReport({ days, plantName, timezone, installedKwp }: { days: DailyEnergy[]; plantName:string; timezone?:string|null; installedKwp?: string | number | null }) {
  const report = useMemo(()=>monthlyEnergy(days,new Date(),timezone),[days,timezone]);
  const capacity = nonNegative(installedKwp);
  const generation = report.summaries[0];
  const yieldKwhKwp = generation.total !== null && capacity !== null && capacity > 0 ? generation.total / capacity : null;
  function download() {
    const blob = new Blob(["\uFEFF"+monthlyCsv(report.records)],{type:"text/csv;charset=utf-8"});
    const url = URL.createObjectURL(blob); const a = document.createElement("a");
    a.href=url;
    a.download=`energia-${plantName.replace(/[^a-zA-Z0-9_-]/g,"_").slice(0,80)}-${report.start}-a-${report.end}.csv`;
    a.click(); window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <details className="rounded-2xl bg-slate-900 border border-white/10 p-4 space-y-4">
    <summary className="cursor-pointer font-bold">Relatório de energia · 30 dias completos</summary>
    <p className="text-xs text-slate-300">{report.start} a {report.end}. Totais apenas de dias informados; dia sem registro não é zero. Não representa economia financeira líquida.</p>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{report.summaries.map(item=><div key={item.key} className="rounded-xl bg-slate-950 p-3 min-w-0">
      <p className="text-xs text-slate-300">{item.label}</p>
      <strong className="block mt-1 text-sm sm:text-lg break-words">{metric(item.total,"kWh",1)}</strong>
      <p className={`text-xs ${item.coverage===30?"text-emerald-300":"text-amber-300"}`}>{item.coverage}/30 dias informados</p>
    </div>)}</div>
    <div className="rounded-xl bg-slate-950 p-3 text-sm"><strong>Rendimento específico registrado: {metric(yieldKwhKwp,"kWh/kWp",1)}</strong><p className="text-xs text-slate-300 mt-1">{generation.coverage}/30 dias informados. {yieldKwhKwp === null ? "Requer geração válida e potência instalada cadastrada." : generation.coverage !== 30 ? "Subtotal dos dias conhecidos, não uma estimativa do mês inteiro." : "Geração registrada por potência instalada."} Desempenho esperado e economia líquida não calculados sem dados de irradiação, tarifas e autoconsumo adequados.</p></div>
    <button type="button" onClick={download} className="min-h-11 px-4 py-2 rounded-xl bg-sky-400 text-slate-950 font-semibold text-sm">Baixar CSV dos 30 dias</button>
  </details>
}
