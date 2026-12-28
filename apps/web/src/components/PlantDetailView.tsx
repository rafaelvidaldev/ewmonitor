import React, { useMemo, useState } from "react";
import { apiFetch } from "../lib/api";
import { explainAlert } from "../lib/alert-explain";

import type { PlantDetailData, MpptConfigRow, InverterReadingRow } from "../lib/plant-detail-types";
export type { PlantDetailData } from "../lib/plant-detail-types";
import { MonthlyEnergyReport } from "./MonthlyEnergyReport";
import { InteractiveTimeChart, type InteractiveTimeChartProps } from "./InteractiveTimeChart";
import { isRecent, formatRelativeTime, metric, nonNegative, percent, finiteNumber, formatKw } from "../lib/telemetry";

const MPPT_COLORS = [
  "#38BDF8",
  "#10B981",
  "#F59E0B",
  "#A78BFA",
  "#FB7185",
  "#2DD4BF",
  "#F97316",
  "#60A5FA",
];

export function PlantDetailView({
  detail,
  alertsMuted = false,
  token,
  range,
  onRangeChange,
  onBack,
  onReload,
}: {
  detail: PlantDetailData;
  alertsMuted?: boolean;
  token: string;
  range: "day" | "week" | "month";
  onRangeChange: (r: "day" | "week" | "month") => void;
  onBack: () => void;
  onReload: () => Promise<void>;
}) {
  const inverters = useMemo(
    () => detail.devices.filter((d) => d.kind === "inverter"),
    [detail.devices]
  );

  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(
    inverters[0]?.id ?? ""
  );
  const [savingMppt, setSavingMppt] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [savingExport, setSavingExport] = useState(false);
  const [customMpptInput, setCustomMpptInput] = useState("");
  const [hoverDayIdx, setHoverDayIdx] = useState<number | null>(null);

  const activeDeviceId =
    inverters.find((i) => i.id === selectedDeviceId)?.id ??
    inverters[0]?.id ??
    "";

  const mpptCfgMap = useMemo(() => {
    const map = new Map<string, MpptConfigRow>();
    for (const c of detail.mpptConfigs) {
      map.set(`${c.device_id}::${c.mppt_index}`, c);
    }
    return map;
  }, [detail.mpptConfigs]);

  async function toggleMpptConnected(
    deviceId: string,
    mpptIndex: number,
    nextConnected: boolean
  ) {
    const key = `${deviceId}::${mpptIndex}`;
    setSavingMppt(key);
    setFeedback(null);
    try {
      const res = await apiFetch<{ resolvedAlerts: number }>(
        `/api/devices/${deviceId}/mppt-config`,
        {
          method: "PUT",
          token,
          body: JSON.stringify({ mpptIndex, connected: nextConnected }),
        }
      );
      setFeedback(
        nextConnected
          ? `Entrada MPPT ${mpptIndex} marcada como conectada (monitoramento ativo).`
          : `Entrada MPPT ${mpptIndex} marcada como NÃO conectada (ignorada nos alertas${
              res.resolvedAlerts > 0
                ? `; ${res.resolvedAlerts} alerta(s) resolvido(s) automaticamente`
                : ""
            }).`
      );
      await onReload();
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : "Erro ao salvar entrada MPPT."
      );
    } finally {
      setSavingMppt(null);
    }
  }

  async function saveExportMode(mode: "zero_export" | "limited" | "unrestricted" | null) {
    setSavingExport(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/plants/${detail.plant.id}/export-mode`, { method: "PATCH", token,
        body: JSON.stringify({ exportMode: mode }) });
      setFeedback("Configuração de exibição registrada. Nenhum comando foi enviado ao inversor.");
      await onReload();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Não foi possível salvar.");
    } finally { setSavingExport(false); }
  }

  // Group inverter readings by device
  const readingsByDevice = useMemo(() => {
    const map = new Map<string, InverterReadingRow[]>();
    for (const r of detail.inverterReadings) {
      const arr = map.get(r.device_id) ?? [];
      arr.push(r);
      map.set(r.device_id, arr);
    }
    for (const rows of map.values()) rows.sort((a,b)=>Date.parse(a.ts)-Date.parse(b.ts));
    return map;
  }, [detail.inverterReadings]);

  // Power series (filter null collector gaps so missing telemetry never draws fake spikes to 0)
  const plantPowerSeries = useMemo(() => {
    const currentPoints = detail.readings.map(r=>({ts:new Date(r.ts),value:nonNegative(r.pv_w) === null ? null : nonNegative(r.pv_w)! / 1000}));
    const list: InteractiveTimeChartProps["series"] = [
      {
        id: "current",
        label:
          range === "day"
            ? "Potência Hoje"
            : range === "week"
              ? "Últimos 7 dias"
              : "Últimos 30 dias",
        color: "#38BDF8",
        points: currentPoints,
      },
    ];

    if (range === "day" && (detail.prevDayReadings?.length ?? 0) >= 2) {
      const prevPoints = detail.prevDayReadings!
        .map((r) => ({
          ts: new Date(new Date(r.ts).getTime() + 24 * 3600 * 1000),
          value: nonNegative(r.pv_w) === null ? null : nonNegative(r.pv_w)! / 1000,
        }));
      if (prevPoints.length >= 2) {
        list.push({
          id: "prev",
          label: "Dia anterior",
          color: "#94A3B8",
          dashed: true,
          points: prevPoints,
        });
      }
    }
    return list;
  }, [detail.readings, detail.prevDayReadings, range]);

  // MPPT comparison series for the selected inverter
  const mpptSeries = useMemo(() => {
    const devReadings = readingsByDevice.get(activeDeviceId) ?? [];
    const mpptIndices = new Set<number>();
    for (const r of devReadings) {
      for (const m of r.mppts ?? []) {
        mpptIndices.add(m.index);
      }
    }

    return Array.from(mpptIndices)
      .sort((a, b) => a - b)
      .map((idx, colorIdx) => ({
        id: `mppt-${idx}`,
        label: `MPPT ${idx}`,
        color: MPPT_COLORS[colorIdx % MPPT_COLORS.length],
        points: devReadings.map((r) => {
          const m = (r.mppts ?? []).find((x) => x.index === idx);
          return {
            ts: new Date(r.ts),
            value: nonNegative(m?.powerW) === null ? null : nonNegative(m?.powerW)! / 1000,
          };
        }),
      }));
  }, [readingsByDevice, activeDeviceId]);

  const latest = detail.latestReading === undefined ? detail.readings[detail.readings.length - 1] : detail.latestReading;
  const recent = isRecent(latest?.ts);
  const hasBattery = Boolean(detail.plant.capabilities?.hasBattery || detail.plant.has_battery || detail.devices.some(d => d.kind === "battery"));
  const hasMeter = detail.plant.capabilities?.hasMeter ?? (detail.plant.has_meter === true || detail.devices.some(d => d.kind === "meter"));
  const isMicro = detail.plant.capabilities?.microinverter ?? (detail.plant.system_type === "micro" || detail.plant.provider === "hoymiles");
  const exportMode = detail.plant.capabilities?.exportMode ?? detail.plant.export_mode ?? null;
  const pvDisplayW = nonNegative(latest?.pv_w);
  const gridVoltageDisplay = nonNegative(latest?.grid_voltage_v);
  const phaseMeasurements = !detail.deviceElectrical?.length && recent && detail.plant.provider === "foxess" && Array.isArray(detail.latestRaw?.datas)
    ? (["R", "S", "T"] as const).flatMap(phase => {
        const read = (variable: string, unit: string) => {
          const item = detail.latestRaw?.datas?.find(d => d.variable === variable && d.unit?.trim().toUpperCase() === unit);
          if (!item || item.value === null || String(item.value).trim() === "") return null;
          const n = Number(item.value);
          return Number.isFinite(n) && n >= 0 ? n : null;
        };
        const voltage = read(`${phase}Volt`, "V");
        const current = read(`${phase}Current`, "A");
        return voltage !== null || current !== null ? [{ phase, voltage, current }] : [];
      }) : [];
  const dailySlice = detail.dailyEnergy.slice(
    range === "week" ? -7 : range === "month" ? -30 : -14
  );
  const maxKwh = Math.max(1, ...dailySlice.map(d=>nonNegative(d.generated_kwh) ?? 0));

  return (
    <section className="space-y-6 min-w-0">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400 hover:text-emerald-300 transition"
          >
            ← Voltar para Usinas
          </button>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white break-words">
              {detail.plant.name}
            </h2>
            {detail.plant.kwp && (
              <span className="px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/[0.08] text-xs font-semibold text-slate-200 tabular-nums">
                {Number(detail.plant.kwp).toFixed(1)} kWp
              </span>
            )}
            <span className="px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/[0.08] text-xs text-slate-300">
              {hasBattery ? "Com bateria" : isMicro ? "Microinversor" : "On-grid"}
            </span>
            {(exportMode === "zero_export" || exportMode === "limited") && <span className="px-2.5 py-1 rounded-lg bg-sky-500/10 border border-sky-500/20 text-xs text-sky-200">{exportMode === "zero_export" ? "Grid zero configurado" : "Exportação limitada"}</span>}
          </div>
          <p className={recent ? "text-xs text-slate-400" : "text-xs text-amber-300"}>
            {latest?.ts ? `Último registro: ${formatRelativeTime(latest.ts)}${recent ? "" : " · dados indisponíveis como atuais"}` : "Sem dados de coleta"}
          </p>
          {detail.telemetry?.timestampSource === "received" ? <p className="text-xs text-slate-300">Recebimento confirmado; horário de medição não informado pelo fabricante.</p> : detail.telemetry?.timestampSource === "unknown" ? <p className="text-xs text-slate-300">Origem do horário não confirmada pelo fabricante.</p> : detail.plant.provider === "foxess" && (detail.latestRaw?._ew_timestamp_source === "received" || (!detail.latestRaw?._ew_timestamp_source && !detail.latestRaw?.time)) && <p className="text-xs text-slate-400">Horário de recebimento; horário de medição não informado pelo fabricante.</p>}
          {detail.plant.city && (
            <p className="text-sm text-slate-400">{detail.plant.city}</p>
          )}
        </div>

        {/* Period Selector */}
        <div className="flex items-center gap-1.5 bg-[#0F172A]/90 p-1 rounded-xl border border-white/[0.08]">
          {(
            [
              ["day", "Dia (Hoje)"],
              ["week", "Semana (7d)"],
              ["month", "Mês (30d)"],
            ] as const
          ).map(([r, label]) => (
            <button
              key={r}
              aria-pressed={range === r}
              onClick={() => onRangeChange(r)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                range === r
                  ? "bg-emerald-500 text-slate-950"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-2.5 text-xs text-emerald-200 flex justify-between items-center">
          <span>{feedback}</span>
          <button onClick={() => setFeedback(null)} className="ml-4 opacity-70 hover:opacity-100">
            ✕
          </button>
        </div>
      )}

      {/* Top KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-4 tabular-nums">
        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5">
          <p className="text-xs text-slate-400">Potência FV registrada</p>
          <p className="text-2xl font-bold text-sky-400 mt-1">
            {recent && pvDisplayW !== null ? `${formatKw(pvDisplayW)}` : "—"}
          </p>
        </div>
        {(hasMeter || gridVoltageDisplay !== null || (latest?.grid_status === "on" || latest?.grid_status === "off")) && (
        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5">
          <p className="text-xs text-slate-400">Tensão da rede</p>
          <p className="text-2xl font-bold text-white mt-1">
            {recent && gridVoltageDisplay !== null && Number.isFinite(gridVoltageDisplay) ? `${gridVoltageDisplay.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} V` : "—"}
          </p>
          <p className="text-xs text-slate-400 mt-1">{recent && (!detail.telemetry || detail.telemetry.operational.current) && latest?.grid_status === "on" ? "Rede disponível" : recent && (!detail.telemetry || detail.telemetry.operational.current) && latest?.grid_status === "off" ? "Rede indisponível" : "Estado da rede não informado"}</p>
        </div>
        )}
        {hasBattery && (
        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5">
          <p className="text-xs text-slate-400">Bateria</p>
          <p className="text-2xl font-bold text-emerald-400 mt-1">
            {recent ? metric(percent(latest?.battery_soc), "%", 0) : "—"}
          </p>
        </div>
        )}
        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5">
          <p className="text-xs text-slate-400">{alertsMuted ? "Inversores" : "Inversores / Alertas"}</p>
          <p className="text-2xl font-bold text-white mt-1">
            {inverters.length}{" "}
            <span className="text-sm font-normal text-slate-400">
              {alertsMuted ? "inv." : `inv. · ${detail.alerts.filter(a => a.status !== "resolvido").length} alertas`}
            </span>
          </p>
        </div>
      </div>

      {!!detail.deviceElectrical?.length && <section className="rounded-2xl border border-white/10 bg-slate-900 p-4">
        <h3 className="font-semibold">Grandezas elétricas por equipamento</h3>
        <p className="text-xs text-slate-400 mt-1">Valores informados individualmente. Não são calculados neutro, terra, média entre fases ou corrente ausente.</p>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 mt-3">{detail.deviceElectrical.map(e => <article key={e.deviceId} className="bg-slate-950 rounded-xl border border-white/10 p-3">
          <h4 className="font-semibold text-sm">{detail.devices.find(d=>d.id===e.deviceId)?.model ?? "Inversor"}</h4>
          <p className="text-xs text-slate-400 mb-2">{e.timestampSource==="measurement"?"Medição":e.timestampSource==="received"?"Recebimento":"Registro"} {formatRelativeTime(e.recordedAt)}{!isRecent(e.recordedAt)?" · desatualizado":""}</p>
          <dl className="grid gap-2 sm:grid-cols-2">{e.quantities.map(q=><div key={q.conductor+"-"+q.quantity+"-"+q.reference} className="bg-slate-900 p-2 rounded-lg">
            <dt className="text-xs text-slate-300">{q.quantity==="current"?"Corrente":q.reference==="phase-neutral"?"Tensão fase-neutro":q.reference==="phase-phase"?"Tensão fase-fase":"Tensão (referência não informada)"} {q.reference==="phase-neutral"?q.conductor+"–N":q.reference==="phase-phase"?q.conductor.split("").join("–"):q.conductor}</dt>
            <dd className="text-sm font-bold text-slate-100 tabular-nums">{q.value.toLocaleString("pt-BR",{minimumFractionDigits:q.unit==="A"?2:1,maximumFractionDigits:q.unit==="A"?2:1})} {q.unit}</dd>
          </div>)}</dl></article>)}</div>
      </section>}
      {phaseMeasurements.length > 0 && <section className="rounded-2xl border border-white/10 bg-slate-900 p-4">
        <h3 className="font-semibold">Grandezas elétricas por fase</h3>
        <p className="text-xs text-slate-400 mt-1">Valores informados pelo inversor. A referência da tensão depende do equipamento.</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-3">{phaseMeasurements.map(({ phase, voltage, current }) => <div key={phase} className="rounded-xl bg-slate-950 p-3"><p className="font-semibold text-sm">Fase {phase}</p>{voltage !== null && <p className="text-sm text-slate-200">Tensão: {voltage.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} V</p>}{current !== null && <p className="text-sm text-slate-200">Corrente: {current.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} A</p>}</div>)}</div>
      </section>}
      {detail.plant.export_config_supported && <details className="rounded-xl border border-white/10 p-3">
        <summary className="cursor-pointer text-sm font-semibold text-slate-300">Configuração de exportação</summary>
        <p className="text-xs text-slate-400 mt-2">Confirme o modo cadastrado no fabricante. Não altera parâmetros do equipamento; ausência de injeção não demonstra grid zero.</p>
        <select value={exportMode ?? ""} disabled={savingExport}
          onChange={(e) => void saveExportMode((e.target.value || null) as "zero_export" | "limited" | "unrestricted" | null)}
          className="mt-2 bg-[#070B14] text-slate-200 rounded-lg border border-white/10 p-2 text-sm">
          <option value="">Não confirmado</option><option value="zero_export">Grid zero</option><option value="limited">Limite parcial</option><option value="unrestricted">Sem limite configurado</option>
        </select>
      </details>}

      <MonthlyEnergyReport days={detail.dailyEnergy} plantName={detail.plant.name} timezone={detail.plant.timezone} installedKwp={detail.plant.kwp} />

      {/* Charts Grid */}
      <div className="grid xl:grid-cols-2 gap-6">
        <InteractiveTimeChart
          title="Série Temporal de Potência"
          subtitle={
            range === "day"
              ? "Hoje vs dia anterior (horário do navegador). Toque ou use o controle para inspecionar."
              : "Use o controle para inspecionar registros e zoom para ampliar o período."
          }
          series={plantPowerSeries}
          unit="kW"
          dayMode={range === "day"}
          maxGapMs={
            range === "month"
              ? 6 * 3600_000
              : range === "week"
                ? 2 * 3600_000
                : 35 * 60_000
          }
        />

        {mpptSeries.some(series => series.points.length > 0) && <div className="space-y-2">
          {inverters.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-400">Inversor no gráfico de MPPTs:</span>
              <select
                value={activeDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                aria-label="Inversor no gráfico de MPPT" className="max-w-full rounded-lg bg-[#0F172A] border border-white/10 px-2.5 py-2 text-slate-200"
              >
                {inverters.map((inv, i) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.model ?? `Inversor ${i + 1}`} ({inv.serial ?? inv.provider_device_id.slice(0, 8)})
                  </option>
                ))}
              </select>
            </div>
          )}
          <InteractiveTimeChart
            title="Comparação entre MPPTs / Strings do Inversor"
            subtitle="Compare cada entrada MPPT no mesmo horário para identificar sombreamento ou string aberta."
            series={mpptSeries}
            unit="kW"
            dayMode={range === "day"}
            maxGapMs={
              range === "month"
                ? 6 * 3600_000
                : range === "week"
                  ? 2 * 3600_000
                  : 35 * 60_000
            }
          />
        </div>}
      </div>

      {/* Per-Inverter Detailed Cards with Manual MPPT Connected Config */}
      <details className="space-y-4 rounded-xl border border-white/10 p-4">
        <summary className="cursor-pointer font-semibold text-slate-300">Diagnóstico avançado de inversores e MPPT ({inverters.length})</summary>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-lg font-bold text-white">
              Dados por Inversor e Entradas MPPT / Strings ({inverters.length})
            </h3>
            <p className="text-xs text-slate-400">
              Desmarque entradas físicas sem painéis conectados — elas são ignoradas no diagnóstico automático mesmo quando mostram tensão por estarem em paralelo.
            </p>
          </div>
        </div>

        <div className="grid xl:grid-cols-2 gap-5">
          {inverters.map((inv, idx) => {
            const devReadings = readingsByDevice.get(inv.id) ?? [];
            const lastInv = devReadings[devReadings.length - 1];
            const invRecent = isRecent(lastInv?.ts);
            const mpptIndices = new Set<number>();
            for (const m of lastInv?.mppts ?? []) mpptIndices.add(m.index);
            for (const c of detail.mpptConfigs) {
              if (c.device_id === inv.id) mpptIndices.add(c.mppt_index);
            }
            const sortedIndices = Array.from(mpptIndices).sort((a, b) => a - b);

            return (
              <div
                key={inv.id}
                className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5 space-y-4 tabular-nums"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.07]">
                  <div>
                    <h4 className="font-bold text-white text-base">
                      {inv.model ?? `Inversor #${idx + 1}`}
                    </h4>
                    <p className="text-xs text-slate-500 font-mono">
                      SN: {inv.serial ?? inv.provider_device_id}
                    </p>
                  </div>
                  <p className={`text-xs ${invRecent ? "text-slate-300" : "text-amber-300"}`}>Último registro: {formatRelativeTime(lastInv?.ts)}{invRecent ? "" : " · dados antigos ou ausentes"}</p>
                  <div className="flex flex-wrap gap-3 text-xs">
                    <span className="px-2.5 py-1 rounded-lg bg-sky-500/15 text-sky-300 font-semibold">
                      AC:{" "}
                      {invRecent ? metric(lastInv?.ac_power_w, "kW", 2, 1000) : "—"}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-white/[0.06] text-slate-200">
                      Temp:{" "}
                      {invRecent ? metric(lastInv?.temperature_c, "°C", 1, 1) : "—"}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-white/[0.06] text-slate-200">
                      Tensão CA reportada:{" "}
                      {invRecent ? metric(lastInv?.grid_voltage_v, "V", 0, 1) : "—"}
                    </span>
                  </div>
                </div>

                {sortedIndices.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Nenhuma leitura de MPPT coletada ainda para este inversor. Clique em &quot;Coletar agora&quot; para buscar.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="text-slate-400 border-b border-white/[0.07]">
                        <tr>
                          <th className="py-2 pr-2">Entrada</th>
                          <th className="py-2 pr-2">Tensão CC (V)</th>
                          <th className="py-2 pr-2">Corrente CC (A)</th>
                          <th className="py-2 pr-2">Potência</th>
                          <th className="py-2 text-right">Status Físico</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {sortedIndices.map((mIdx) => {
                          const reading = (invRecent ? lastInv?.mppts ?? [] : []).find(
                            (m) => m.index === mIdx
                          );
                          const cfg = mpptCfgMap.get(`${inv.id}::${mIdx}`);
                          const connected = cfg ? cfg.connected : true;
                          const isSaving = savingMppt === `${inv.id}::${mIdx}`;

                          return (
                            <tr
                              key={mIdx}
                              className={!connected ? "opacity-55" : ""}
                            >
                              <td className="py-2.5 pr-2 font-semibold text-white">
                                MPPT / String {mIdx}
                              </td>
                              <td className="py-2.5 pr-2 text-slate-300">
                                {reading?.voltageV !== null &&
                                reading?.voltageV !== undefined
                                  ? `${reading.voltageV.toFixed(1)} V`
                                  : "—"}
                              </td>
                              <td className="py-2.5 pr-2 font-semibold text-emerald-300">
                                {reading?.currentA !== null &&
                                reading?.currentA !== undefined
                                  ? `${reading.currentA.toFixed(2)} A`
                                  : "—"}
                              </td>
                              <td className="py-2.5 pr-2 font-semibold text-sky-300">
                                {reading?.powerW !== null &&
                                reading?.powerW !== undefined
                                  ? `${(reading.powerW / 1000).toFixed(2)} kW`
                                  : "—"}
                              </td>
                              <td className="py-2.5 text-right">
                                <button
                                  disabled={isSaving}
                                  onClick={() =>
                                    void toggleMpptConnected(
                                      inv.id,
                                      mIdx,
                                      !connected
                                    )
                                  }
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                                    connected
                                      ? "bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 border border-emerald-500/30"
                                      : "bg-slate-800 text-slate-400 hover:text-white border border-white/10"
                                  }`}
                                >
                                  {isSaving
                                    ? "Salvando..."
                                    : connected
                                      ? "✓ Conectada"
                                      : "⊘ Não conectada"}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Add manual disconnected entry (e.g. inverter with 28 inputs where 25..28 are unused) */}
                <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center gap-2 text-xs">
                  <input
                    type="number"
                    aria-label="Número da entrada MPPT"
                    min={1}
                    max={64}
                    placeholder="Nº entrada (ex: 4)"
                    value={customMpptInput}
                    onChange={(e) => setCustomMpptInput(e.target.value)}
                    className="w-36 rounded-lg bg-[#070B14] border border-white/10 px-2.5 py-1 text-white"
                  />
                  <button
                    onClick={() => {
                      const n = Number(customMpptInput);
                      if (Number.isInteger(n) && n >= 1 && n <= 64) {
                        setCustomMpptInput("");
                        void toggleMpptConnected(inv.id, n, false);
                      }
                    }}
                    className="px-3 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 transition"
                  >
                    Marcar como não conectada
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </details>

      {/* Bottom 2-Column: Daily Comparison Bars + Plant Alerts */}
      <div className="grid xl:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5 space-y-3 tabular-nums">
          <div className="flex justify-between items-center">
            <h3 className="text-sm font-semibold text-white">
              Comparação com Dias Anteriores (kWh)
            </h3>
            {hoverDayIdx !== null && dailySlice[hoverDayIdx] && (
              <span className="text-xs text-emerald-300 font-semibold">
                {dailySlice[hoverDayIdx].day}:{" "}
                {metric(nonNegative(dailySlice[hoverDayIdx].generated_kwh), "kWh", 1)}
              </span>
            )}
          </div>
          {dailySlice.length === 0 ? (
            <p className="text-xs text-slate-500">Sem histórico diário ainda.</p>
          ) : (
            <div className="space-y-2">
              {dailySlice.map((d, i) => {
                const val = nonNegative(d.generated_kwh);
                const pct = val === null ? 0 : Math.round((val / maxKwh) * 100);
                return (
                  <div
                    key={d.day}
                    onMouseEnter={() => setHoverDayIdx(i)}
                    onMouseLeave={() => setHoverDayIdx(null)}
                    className="flex items-center gap-3 text-xs cursor-default"
                  >
                    <span className="w-12 text-slate-400">{d.day.slice(5, 10)}</span>
                    <div className="flex-1 h-3 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-emerald-500 to-teal-300 rounded-full transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-16 text-right font-semibold text-slate-200">
                      {metric(val, "kWh", 1)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">
            {alertsMuted ? "Alertas ocultos" : `Alertas da usina (${detail.alerts.length})`}
          </h3>
          {alertsMuted ? <p className="text-xs text-slate-400">Modo de testes ativo. Histórico preservado.</p> : detail.alerts.length === 0 ? (
            <p className="text-xs text-slate-500">
              Nenhum alerta registrado para esta usina.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
              {detail.alerts.map((a) => {
                const exp = explainAlert({
                  ...a,
                  plant_name: detail.plant.name,
                  plant_city: detail.plant.city,
                });
                return (
                  <div
                    key={a.id}
                    className="p-3.5 rounded-xl bg-[#070B14]/90 border border-white/[0.06] text-xs space-y-1.5"
                  >
                    <div className="flex justify-between items-center gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`uppercase font-bold px-2 py-0.5 rounded-full text-[10px] ${
                            a.severity === "alta"
                              ? "bg-rose-500/20 text-rose-300"
                              : a.severity === "media"
                                ? "bg-amber-500/20 text-amber-300"
                                : "bg-sky-500/20 text-sky-300"
                          }`}
                        >
                          {a.severity === "alta"
                            ? "Crítico"
                            : a.severity === "media"
                              ? "Atenção"
                              : "Info"}
                        </span>
                        <span className="font-semibold text-slate-100">
                          {exp.title}
                        </span>
                      </div>
                      <span className="text-slate-400 capitalize shrink-0">
                        {a.status}
                      </span>
                    </div>
                    <p className="text-slate-300 leading-relaxed">
                      {exp.summary}
                    </p>
                    <p className="text-[11px] text-emerald-300/90">
                      <strong>O que verificar:</strong> {exp.action}
                    </p>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {new Date(a.opened_at).toLocaleString("pt-BR")}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
