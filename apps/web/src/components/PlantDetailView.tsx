import React, { useMemo, useState } from "react";
import { apiFetch } from "../lib/api";
import { explainAlert } from "../lib/alert-explain";

export interface MpptPoint {
  index: number;
  voltageV: number | null;
  currentA: number | null;
  powerW: number | null;
}

export interface InverterReadingRow {
  device_id: string;
  ts: string;
  ac_power_w: string | null;
  dc_power_w: string | null;
  temperature_c: string | null;
  efficiency_pct: string | null;
  grid_voltage_v: string | null;
  mppts: MpptPoint[];
}

export interface MpptConfigRow {
  device_id: string;
  mppt_index: number;
  connected: boolean;
  label: string | null;
}

export interface PlantDetailData {
  plant: {
    id: string;
    name: string;
    kwp: string | null;
    kind: "on_grid" | "hybrid";
    has_battery: boolean;
    city: string | null;
    provider?: string | null;
  };
  range: "day" | "week" | "month";
  devices: Array<{
    id: string;
    provider_device_id: string;
    kind: "inverter" | "battery" | "meter" | "other";
    model: string | null;
    serial: string | null;
  }>;
  mpptConfigs: MpptConfigRow[];
  inverterReadings: InverterReadingRow[];
  readings: Array<{
    ts: string;
    pv_w: string | null;
    load_w: string | null;
    battery_soc: string | null;
    grid_voltage_v: string | null;
    grid_status: string;
    work_mode: string;
  }>;
  prevDayReadings?: Array<{ ts: string; pv_w: string | null }>;
  dailyEnergy: Array<{
    day: string;
    generated_kwh: string | null;
  }>;
  alerts: Array<{
    id: string;
    type: string;
    severity: "info" | "media" | "alta";
    status: "aberto" | "reconhecido" | "resolvido";
    opened_at: string;
    data: Record<string, unknown>;
  }>;
  latestRaw?: {
    station?: { dataItemMap?: Record<string, unknown> };
    dataItemMap?: Record<string, unknown>;
  } | null;
}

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

interface InteractiveTimeChartProps {
  title: string;
  subtitle?: string;
  series: Array<{
    id: string;
    label: string;
    color: string;
    dashed?: boolean;
    points: Array<{ ts: Date; value: number }>;
  }>;
  unit: string;
}

function InteractiveTimeChart({
  title,
  subtitle,
  series,
  unit,
}: InteractiveTimeChartProps) {
  const [zoom, setZoom] = useState<1 | 2 | 4>(1);
  const [panPct, setPanPct] = useState(0);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const primary = series[0]?.points ?? [];
  const totalCount = primary.length;

  const { startIdx, endIdx } = useMemo(() => {
    if (totalCount <= 2 || zoom === 1) {
      return { startIdx: 0, endIdx: totalCount };
    }
    const windowSize = Math.max(2, Math.ceil(totalCount / zoom));
    const maxStart = Math.max(0, totalCount - windowSize);
    const start = Math.round((panPct / 100) * maxStart);
    return { startIdx: start, endIdx: Math.min(totalCount, start + windowSize) };
  }, [totalCount, zoom, panPct]);

  const slicedSeries = useMemo(
    () =>
      series.map((s) => ({
        ...s,
        points: s.points.slice(startIdx, endIdx),
      })),
    [series, startIdx, endIdx]
  );

  const maxVal = useMemo(() => {
    let m = 0.5;
    for (const s of slicedSeries) {
      for (const p of s.points) {
        if (p.value > m) m = p.value;
      }
    }
    return m;
  }, [slicedSeries]);

  const width = 680;
  const height = 210;
  const padL = 44;
  const padR = 14;
  const padT = 16;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const visibleCount = slicedSeries[0]?.points.length ?? 0;

  return (
    <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-white">{title}</h3>
          {subtitle && <p className="text-xs text-slate-400">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-1.5 text-xs">
          <span className="text-slate-500 mr-1">Zoom:</span>
          {([1, 2, 4] as const).map((z) => (
            <button
              key={z}
              onClick={() => {
                setZoom(z);
                if (z === 1) setPanPct(0);
              }}
              className={`px-2 py-0.5 rounded-md font-medium transition ${
                zoom === z
                  ? "bg-sky-500/25 text-sky-300 border border-sky-400/40"
                  : "bg-white/[0.05] text-slate-400 hover:text-white"
              }`}
            >
              {z}x
            </button>
          ))}
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap gap-3 text-xs">
        {series.map((s) => (
          <span key={s.id} className="inline-flex items-center gap-1.5 text-slate-300">
            <span
              className="inline-block w-3 h-0.5 rounded"
              style={{
                backgroundColor: s.color,
                borderTop: s.dashed ? `2px dashed ${s.color}` : undefined,
              }}
            />
            {s.label}
          </span>
        ))}
      </div>

      {visibleCount < 2 ? (
        <p className="text-xs text-slate-500 py-10 text-center">
          Aguardando mais leituras no período selecionado para desenhar o gráfico.
        </p>
      ) : (
        <div className="relative">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-52 select-none"
            onMouseLeave={() => setHoverIdx(null)}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = ((e.clientX - rect.left) / rect.width) * width;
              const ratio = Math.max(0, Math.min(1, (relX - padL) / plotW));
              setHoverIdx(Math.round(ratio * (visibleCount - 1)));
            }}
          >
            {/* Horizontal grid lines */}
            {[0, 0.25, 0.5, 0.75, 1].map((f) => {
              const y = padT + plotH * (1 - f);
              return (
                <g key={f}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={width - padR}
                    y2={y}
                    stroke="rgba(148,163,184,0.12)"
                    strokeWidth="1"
                  />
                  <text
                    x={padL - 6}
                    y={y + 3}
                    textAnchor="end"
                    fill="#64748B"
                    fontSize="10"
                  >
                    {(maxVal * f).toFixed(1)}
                  </text>
                </g>
              );
            })}

            {/* Lines */}
            {slicedSeries.map((s) => {
              if (s.points.length < 2) return null;
              const d = s.points
                .map((p, i) => {
                  const x = padL + (i / Math.max(1, s.points.length - 1)) * plotW;
                  const y = padT + plotH * (1 - p.value / maxVal);
                  return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
                })
                .join(" ");
              return (
                <path
                  key={s.id}
                  d={d}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.dashed ? 1.8 : 2.4}
                  strokeDasharray={s.dashed ? "5 4" : undefined}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            })}

            {/* Hover crosshair */}
            {hoverIdx !== null && hoverIdx < visibleCount && (
              <line
                x1={padL + (hoverIdx / Math.max(1, visibleCount - 1)) * plotW}
                y1={padT}
                x2={padL + (hoverIdx / Math.max(1, visibleCount - 1)) * plotW}
                y2={padT + plotH}
                stroke="rgba(255,255,255,0.35)"
                strokeDasharray="3 3"
              />
            )}

            {/* X-axis labels */}
            {[0, Math.floor((visibleCount - 1) / 2), visibleCount - 1].map(
              (idx) => {
                const pt = slicedSeries[0].points[idx];
                if (!pt) return null;
                const x = padL + (idx / Math.max(1, visibleCount - 1)) * plotW;
                return (
                  <text
                    key={idx}
                    x={x}
                    y={height - 6}
                    textAnchor={
                      idx === 0
                        ? "start"
                        : idx === visibleCount - 1
                          ? "end"
                          : "middle"
                    }
                    fill="#64748B"
                    fontSize="10"
                  >
                    {pt.ts.toLocaleString("pt-BR", {
                      day: "2-digit",
                      month: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </text>
                );
              }
            )}
          </svg>

          {/* Interactive Tooltip */}
          {hoverIdx !== null && slicedSeries[0]?.points[hoverIdx] && (
            <div className="mt-2 rounded-xl bg-[#070B14]/95 border border-white/10 px-3.5 py-2 text-xs flex flex-wrap items-center gap-4 tabular-nums">
              <span className="text-slate-400 font-medium">
                {slicedSeries[0].points[hoverIdx].ts.toLocaleString("pt-BR")}
              </span>
              {slicedSeries.map((s) => {
                const pt = s.points[hoverIdx];
                if (!pt) return null;
                return (
                  <span key={s.id} className="inline-flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: s.color }}
                    />
                    <span className="text-slate-300">{s.label}:</span>
                    <strong className="text-white">
                      {pt.value.toFixed(2)} {unit}
                    </strong>
                  </span>
                );
              })}
            </div>
          )}

          {/* Pan slider when zoomed */}
          {zoom > 1 && (
            <div className="mt-2 flex items-center gap-3 text-xs text-slate-400">
              <span>Navegar no tempo:</span>
              <input
                type="range"
                min={0}
                max={100}
                value={panPct}
                onChange={(e) => setPanPct(Number(e.target.value))}
                className="flex-1 accent-sky-400"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function PlantDetailView({
  detail,
  token,
  range,
  onRangeChange,
  onBack,
  onReload,
}: {
  detail: PlantDetailData;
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

  // Group inverter readings by device
  const readingsByDevice = useMemo(() => {
    const map = new Map<string, InverterReadingRow[]>();
    for (const r of detail.inverterReadings) {
      const arr = map.get(r.device_id) ?? [];
      arr.push(r);
      map.set(r.device_id, arr);
    }
    return map;
  }, [detail.inverterReadings]);

  // Power series (current period + optional previous day comparison in day mode)
  const plantPowerSeries = useMemo(() => {
    const currentPoints = detail.readings.map((r) => ({
      ts: new Date(r.ts),
      value: Number(r.pv_w ?? 0) / 1000,
    }));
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
      list.push({
        id: "prev",
        label: "Dia anterior",
        color: "#94A3B8",
        dashed: true,
        points: detail.prevDayReadings!.map((r) => ({
          ts: new Date(new Date(r.ts).getTime() + 24 * 3600 * 1000),
          value: Number(r.pv_w ?? 0) / 1000,
        })),
      });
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
            value: Number(m?.powerW ?? 0) / 1000,
          };
        }),
      }));
  }, [readingsByDevice, activeDeviceId]);

  const latest = detail.readings[detail.readings.length - 1];
  const dailySlice = detail.dailyEnergy.slice(
    range === "week" ? -7 : range === "month" ? -30 : -14
  );
  const maxKwh = Math.max(
    1,
    ...dailySlice.map((d) => Number(d.generated_kwh ?? 0))
  );

  return (
    <section className="space-y-6">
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
            <h2 className="text-3xl font-extrabold tracking-tight text-white">
              {detail.plant.name}
            </h2>
            {detail.plant.kwp && (
              <span className="px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/[0.08] text-xs font-semibold text-slate-200 tabular-nums">
                {Number(detail.plant.kwp).toFixed(1)} kWp
              </span>
            )}
            <span className="px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/[0.08] text-xs text-slate-300">
              {detail.plant.kind === "hybrid" ? "Híbrida" : "On-Grid"}
            </span>
          </div>
          {detail.plant.city && (
            <p className="text-sm text-slate-400">{detail.plant.city}</p>
          )}
        </div>

        {/* Period Selector */}
        <div className="flex items-center gap-1.5 bg-[#0F172A]/90 p-1 rounded-xl border border-white/[0.08]">
          {(
            [
              ["day", "Dia (24h)"],
              ["week", "Semana (7d)"],
              ["month", "Mês (30d)"],
            ] as const
          ).map(([r, label]) => (
            <button
              key={r}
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
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 tabular-nums">
        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5">
          <p className="text-xs text-slate-400">Potência PV Agora</p>
          <p className="text-2xl font-bold text-sky-400 mt-1">
            {latest?.pv_w ? `${(Number(latest.pv_w) / 1000).toFixed(2)} kW` : "—"}
          </p>
        </div>
        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5">
          <p className="text-xs text-slate-400">Energia da Celesc</p>
          <p className="text-2xl font-bold text-white mt-1">
            {latest?.grid_voltage_v
              ? `${Number(latest.grid_voltage_v).toFixed(1)} V`
              : "—"}
          </p>
        </div>
        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5">
          <p className="text-xs text-slate-400">Bateria</p>
          <p className="text-2xl font-bold text-emerald-400 mt-1">
            {latest?.battery_soc
              ? `${Math.round(Number(latest.battery_soc))}%`
              : "—"}
          </p>
        </div>
        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5">
          <p className="text-xs text-slate-400">Inversores / Alertas</p>
          <p className="text-2xl font-bold text-white mt-1">
            {inverters.length}{" "}
            <span className="text-sm font-normal text-slate-400">
              inv • {detail.alerts.filter((a) => a.status !== "resolvido").length} alertas
            </span>
          </p>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid xl:grid-cols-2 gap-6">
        <InteractiveTimeChart
          title="Série Temporal de Potência"
          subtitle="Passe o mouse para ver valores exatos e use o zoom para inspecionar quedas."
          series={plantPowerSeries}
          unit="kW"
        />

        <div className="space-y-2">
          {inverters.length > 1 && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-400">Inversor no gráfico de MPPTs:</span>
              <select
                value={activeDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                className="rounded-lg bg-[#0F172A] border border-white/10 px-2.5 py-1 text-slate-200"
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
          />
        </div>
      </div>

      {/* Per-Inverter Detailed Cards with Manual MPPT Connected Config */}
      <div className="space-y-4">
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
                  <div className="flex flex-wrap gap-3 text-xs">
                    <span className="px-2.5 py-1 rounded-lg bg-sky-500/15 text-sky-300 font-semibold">
                      AC:{" "}
                      {lastInv?.ac_power_w
                        ? `${(Number(lastInv.ac_power_w) / 1000).toFixed(2)} kW`
                        : "—"}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-white/[0.06] text-slate-200">
                      Temp:{" "}
                      {lastInv?.temperature_c
                        ? `${Number(lastInv.temperature_c).toFixed(1)} °C`
                        : "—"}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-white/[0.06] text-slate-200">
                      Rede:{" "}
                      {lastInv?.grid_voltage_v
                        ? `${Number(lastInv.grid_voltage_v).toFixed(0)} V`
                        : "—"}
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
                          <th className="py-2 pr-2">Tensão (V)</th>
                          <th className="py-2 pr-2">Corrente (A)</th>
                          <th className="py-2 pr-2">Potência</th>
                          <th className="py-2 text-right">Status Físico</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {sortedIndices.map((mIdx) => {
                          const reading = (lastInv?.mppts ?? []).find(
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
                <div className="pt-2 border-t border-white/[0.06] flex items-center gap-2 text-xs">
                  <input
                    type="number"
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
      </div>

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
                {Number(dailySlice[hoverDayIdx].generated_kwh ?? 0).toFixed(1)} kWh
              </span>
            )}
          </div>
          {dailySlice.length === 0 ? (
            <p className="text-xs text-slate-500">Sem histórico diário ainda.</p>
          ) : (
            <div className="space-y-2">
              {dailySlice.map((d, i) => {
                const val = Number(d.generated_kwh ?? 0);
                const pct = Math.max(3, Math.round((val / maxKwh) * 100));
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
                      {val.toFixed(1)} kWh
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">
            Alertas da Usina ({detail.alerts.length})
          </h3>
          {detail.alerts.length === 0 ? (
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
