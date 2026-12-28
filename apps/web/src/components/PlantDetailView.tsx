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
    system_type?: "on_grid" | "hybrid" | "micro" | null;
    has_meter?: boolean | null;
    export_mode?: "zero_export" | "limited" | "unrestricted" | null;
    export_config_supported?: boolean;
    capabilities?: { hasBattery: boolean; hasMeter: boolean; microinverter: boolean; exportMode?: "zero_export" | "limited" | "unrestricted" | null };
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
  latestReading?: PlantDetailData["readings"][number] | null;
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
    datas?: Array<{ variable: string; unit?: string; value: string | number | null }>;
    _ew_timestamp_source?: "measurement" | "received";
    time?: string;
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
    points: Array<{ ts: Date; value: number | null }>;
  }>;
  unit: string;
  maxGapMs?: number;
  dayMode?: boolean;
}

function InteractiveTimeChart({
  title,
  subtitle,
  series,
  unit,
  maxGapMs = 35 * 60_000,
  dayMode = false,
}: InteractiveTimeChartProps) {
  const [zoom, setZoom] = useState<1 | 2 | 4>(1);
  const [panPct, setPanPct] = useState(0);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const primary = series[0]?.points ?? [];
  const validPrimary = useMemo(
    () => primary.filter((p): p is { ts: Date; value: number } => p.value !== null),
    [primary]
  );

  const { windowStartMs, windowEndMs } = useMemo(() => {
    let minT: number;
    let maxT: number;

    if (dayMode) {
      const refDate =
        validPrimary[validPrimary.length - 1]?.ts ?? new Date();
      const solarStart = new Date(refDate);
      solarStart.setHours(5, 30, 0, 0);
      const solarEnd = new Date(refDate);
      solarEnd.setHours(19, 30, 0, 0);
      minT = solarStart.getTime();
      maxT = solarEnd.getTime();

      for (const s of series) {
        for (const p of s.points) {
          if (p.value !== null && p.value > 0.05) {
            const t = p.ts.getTime();
            if (t >= minT - 3 * 3600_000 && t < minT) minT = t;
            if (t <= maxT + 3 * 3600_000 && t > maxT) maxT = t;
          }
        }
      }
    } else {
      const allTs: number[] = [];
      for (const s of series) {
        for (const p of s.points) {
          if (p.value !== null) allTs.push(p.ts.getTime());
        }
      }
      if (allTs.length < 2) {
        return { windowStartMs: 0, windowEndMs: 1 };
      }
      minT = Math.min(...allTs);
      maxT = Math.max(...allTs);
    }

    const fullSpan = Math.max(60_000, maxT - minT);
    if (zoom === 1) {
      return { windowStartMs: minT, windowEndMs: minT + fullSpan };
    }
    const winSpan = fullSpan / zoom;
    const maxStart = minT + (fullSpan - winSpan);
    const start = minT + (panPct / 100) * (maxStart - minT);
    return { windowStartMs: start, windowEndMs: start + winSpan };
  }, [series, validPrimary, dayMode, zoom, panPct]);

  const slicedSeries = useMemo(
    () =>
      series.map((s) => ({
        ...s,
        points: s.points.filter((p) => {
          const t = p.ts.getTime();
          return p.value !== null && t >= windowStartMs && t <= windowEndMs;
        }) as Array<{ ts: Date; value: number }>,
      })),
    [series, windowStartMs, windowEndMs]
  );

  const visiblePrimary = slicedSeries[0]?.points ?? [];
  const totalNonNull = useMemo(
    () => slicedSeries.reduce((acc, s) => acc + s.points.length, 0),
    [slicedSeries]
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
  const timeSpanMs = Math.max(1, windowEndMs - windowStartMs);

  const timeToX = (tsMs: number) =>
    padL + ((tsMs - windowStartMs) / timeSpanMs) * plotW;

  const hoverAnchorPt =
    hoverIdx !== null ? visiblePrimary[hoverIdx] ?? null : null;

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
      <div
        className={`flex flex-wrap gap-x-3 gap-y-1.5 text-xs ${
          series.length > 10 ? "max-h-14 overflow-y-auto pr-1" : ""
        }`}
      >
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

      {validPrimary.length < 2 || totalNonNull < 2 ? (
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
              if (visiblePrimary.length === 0) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = ((e.clientX - rect.left) / rect.width) * width;
              const ratio = Math.max(0, Math.min(1, (relX - padL) / plotW));
              const targetMs = windowStartMs + ratio * timeSpanMs;
              let bestIdx = 0;
              let bestDiff = Infinity;
              for (let i = 0; i < visiblePrimary.length; i += 1) {
                const diff = Math.abs(visiblePrimary[i].ts.getTime() - targetMs);
                if (diff < bestDiff) {
                  bestDiff = diff;
                  bestIdx = i;
                }
              }
              setHoverIdx(bestIdx);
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

            {/* Lines (splitting segments cleanly across missing gaps so null never drops to zero) */}
            {slicedSeries.map((s) => {
              if (s.points.length < 2) return null;
              const d = s.points
                .map((p, i) => {
                  const x = timeToX(p.ts.getTime());
                  const y = padT + plotH * (1 - p.value / maxVal);
                  const prev = i > 0 ? s.points[i - 1] : null;
                  const isGap =
                    prev !== null &&
                    p.ts.getTime() - prev.ts.getTime() > maxGapMs;
                  return `${i === 0 || isGap ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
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
            {hoverAnchorPt && (
              <line
                x1={timeToX(hoverAnchorPt.ts.getTime())}
                y1={padT}
                x2={timeToX(hoverAnchorPt.ts.getTime())}
                y2={padT + plotH}
                stroke="rgba(255,255,255,0.35)"
                strokeDasharray="3 3"
              />
            )}

            {/* X-axis labels */}
            {(dayMode ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.5, 1]).map((frac, idx, arr) => {
              const labelDate = new Date(windowStartMs + frac * timeSpanMs);
              const x = padL + frac * plotW;
              const isLast = idx === arr.length - 1;
              return (
                <text
                  key={idx}
                  x={x}
                  y={height - 6}
                  textAnchor={idx === 0 ? "start" : isLast ? "end" : "middle"}
                  fill="#64748B"
                  fontSize="10"
                >
                  {dayMode
                    ? labelDate.toLocaleTimeString("pt-BR", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : labelDate.toLocaleString("pt-BR", {
                        day: "2-digit",
                        month: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                </text>
              );
            })}
          </svg>

          {/* Interactive Tooltip */}
          {hoverAnchorPt && (
            <div className="mt-2 rounded-xl bg-[#070B14]/95 border border-white/10 px-3.5 py-2 text-xs flex flex-wrap items-center gap-4 tabular-nums">
              <span className="text-slate-400 font-medium">
                {hoverAnchorPt.ts.toLocaleString("pt-BR")}
              </span>
              {slicedSeries.slice(0, 14).map((s) => {
                let nearest: { ts: Date; value: number } | null = null;
                let bestDiff = Infinity;
                const target = hoverAnchorPt.ts.getTime();
                for (const pt of s.points) {
                  const diff = Math.abs(pt.ts.getTime() - target);
                  if (diff < bestDiff) {
                    bestDiff = diff;
                    nearest = pt;
                  }
                }
                if (!nearest || bestDiff > maxGapMs) return null;
                return (
                  <span key={s.id} className="inline-flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: s.color }}
                    />
                    <span className="text-slate-300">{s.label}:</span>
                    <strong className="text-white">
                      {nearest.value.toFixed(2)} {unit}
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
    return map;
  }, [detail.inverterReadings]);

  // Power series (filter null collector gaps so missing telemetry never draws fake spikes to 0)
  const plantPowerSeries = useMemo(() => {
    const currentPoints = detail.readings
      .filter((r) => r.pv_w !== null && r.pv_w !== undefined)
      .map((r) => ({
        ts: new Date(r.ts),
        value: Number(r.pv_w) / 1000,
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
      const prevPoints = detail.prevDayReadings!
        .filter((r) => r.pv_w !== null && r.pv_w !== undefined)
        .map((r) => ({
          ts: new Date(new Date(r.ts).getTime() + 24 * 3600 * 1000),
          value: Number(r.pv_w) / 1000,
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
            value: m?.powerW !== null && m?.powerW !== undefined ? Number(m.powerW) / 1000 : null,
          };
        }),
      }));
  }, [readingsByDevice, activeDeviceId]);

  const latest = detail.latestReading ?? detail.readings[detail.readings.length - 1];
  const isRecent = (ts: string | undefined) => {
    const age = ts ? Date.now() - new Date(ts).getTime() : NaN;
    return Number.isFinite(age) && age >= -5 * 60_000 && age < 10 * 60_000;
  };
  const latestAge = latest?.ts ? Math.max(0, Math.floor((Date.now() - new Date(latest.ts).getTime()) / 60_000)) : null;
  const recent = isRecent(latest?.ts);
  const hasBattery = Boolean(detail.plant.capabilities?.hasBattery || detail.plant.has_battery || detail.devices.some(d => d.kind === "battery"));
  const hasMeter = detail.plant.capabilities?.hasMeter ?? (detail.plant.has_meter === true || detail.devices.some(d => d.kind === "meter"));
  const isMicro = detail.plant.capabilities?.microinverter ?? (detail.plant.system_type === "micro" || detail.plant.provider === "hoymiles");
  const exportMode = detail.plant.capabilities?.exportMode ?? detail.plant.export_mode ?? null;
  const latestWithPv = useMemo(() => {
    for (let i = detail.readings.length - 1; i >= 0; i -= 1) {
      if (detail.readings[i]?.pv_w !== null && detail.readings[i]?.pv_w !== undefined) {
        return detail.readings[i];
      }
    }
    return null;
  }, [detail.readings]);

  const latestWithVoltage = useMemo(() => {
    for (let i = detail.readings.length - 1; i >= 0; i -= 1) {
      if (
        detail.readings[i]?.grid_voltage_v !== null &&
        detail.readings[i]?.grid_voltage_v !== undefined
      ) {
        return detail.readings[i];
      }
    }
    return null;
  }, [detail.readings]);

  const inverterAggregateKpi = useMemo(() => {
    if (inverters.length === 0) return { acPowerW: null, gridVoltageV: null };
    let acSum = 0;
    let hasAc = false;
    let voltSum = 0;
    let voltCount = 0;
    for (const inv of inverters) {
      const list = readingsByDevice.get(inv.id) ?? [];
      const lastInv = list[list.length - 1];
      if (!lastInv || !isRecent(lastInv.ts)) continue;
      if (lastInv.ac_power_w !== null && lastInv.ac_power_w !== undefined) {
        acSum += Number(lastInv.ac_power_w);
        hasAc = true;
      }
      if (lastInv.grid_voltage_v !== null && lastInv.grid_voltage_v !== undefined) {
        voltSum += Number(lastInv.grid_voltage_v);
        voltCount += 1;
      }
    }
    return {
      acPowerW: hasAc ? acSum : null,
      gridVoltageV: inverters.length === 1 && voltCount === 1 ? voltSum : null,
    };
  }, [inverters, readingsByDevice]);

  const pvDisplayW =
    latest?.pv_w !== null && latest?.pv_w !== undefined
      ? Number(latest.pv_w)
      : isRecent(latestWithPv?.ts) && latestWithPv?.pv_w !== null && latestWithPv?.pv_w !== undefined
        ? Number(latestWithPv.pv_w)
        : inverterAggregateKpi.acPowerW;
  const pvFallbackHint =
    latest?.pv_w === null && isRecent(latestWithPv?.ts) && latestWithPv?.ts
      ? `Última leitura às ${new Date(latestWithPv.ts).toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
        })}`
      : latest?.pv_w === null && inverterAggregateKpi.acPowerW !== null
        ? "Soma AC dos inversores"
        : null;

  const gridVoltageDisplay =
    latest?.grid_voltage_v !== null && latest?.grid_voltage_v !== undefined
      ? Number(latest.grid_voltage_v)
      : isRecent(latestWithVoltage?.ts) && latestWithVoltage?.grid_voltage_v !== null &&
          latestWithVoltage?.grid_voltage_v !== undefined
        ? Number(latestWithVoltage.grid_voltage_v)
        : inverterAggregateKpi.gridVoltageV;
  const phaseMeasurements = recent && detail.plant.provider === "foxess" && Array.isArray(detail.latestRaw?.datas)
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
              {hasBattery ? "Com bateria" : isMicro ? "Microinversor" : "On-grid"}
            </span>
            {(exportMode === "zero_export" || exportMode === "limited") && <span className="px-2.5 py-1 rounded-lg bg-sky-500/10 border border-sky-500/20 text-xs text-sky-200">{exportMode === "zero_export" ? "Grid zero configurado" : "Exportação limitada"}</span>}
          </div>
          <p className={recent ? "text-xs text-slate-400" : "text-xs text-amber-300"}>
            {latestAge === null || !Number.isFinite(latestAge) ? "Sem dados de coleta" : `Último registro: há ${latestAge < 60 ? latestAge + " min" : latestAge < 1440 ? Math.floor(latestAge/60) + " h" : Math.floor(latestAge/1440) + " d"}${recent ? "" : " · dados desatualizados"}`}
          </p>
          {detail.plant.provider === "foxess" && (detail.latestRaw?._ew_timestamp_source === "received" || (!detail.latestRaw?._ew_timestamp_source && !detail.latestRaw?.time)) && <p className="text-xs text-slate-400">Horário de recebimento; horário de medição não informado pelo fabricante.</p>}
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
          <p className="text-xs text-slate-400">Potência PV Agora</p>
          <p className="text-2xl font-bold text-sky-400 mt-1">
            {recent && pvDisplayW !== null ? `${(pvDisplayW / 1000).toFixed(2)} kW` : "—"}
          </p>
          {recent && pvFallbackHint && (
            <p className="text-[11px] text-slate-400 mt-0.5">{pvFallbackHint}</p>
          )}
        </div>
        {(hasMeter || gridVoltageDisplay !== null || (latest?.grid_status === "on" || latest?.grid_status === "off")) && (
        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5">
          <p className="text-xs text-slate-400">Tensão da rede</p>
          <p className="text-2xl font-bold text-white mt-1">
            {recent && gridVoltageDisplay !== null && Number.isFinite(gridVoltageDisplay) ? `${gridVoltageDisplay.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} V` : "—"}
          </p>
          <p className="text-xs text-slate-400 mt-1">{recent && latest?.grid_status === "on" ? "Rede disponível" : recent && latest?.grid_status === "off" ? "Rede indisponível" : "Estado da rede não informado"}</p>
        </div>
        )}
        {hasBattery && (
        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5">
          <p className="text-xs text-slate-400">Bateria</p>
          <p className="text-2xl font-bold text-emerald-400 mt-1">
            {recent && latest?.battery_soc !== null && latest?.battery_soc !== undefined
              ? `${Math.round(Number(latest.battery_soc))}%`
              : "—"}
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

      {/* Charts Grid */}
      <div className="grid xl:grid-cols-2 gap-6">
        <InteractiveTimeChart
          title="Série Temporal de Potência"
          subtitle={
            range === "day"
              ? "Hoje vs dia anterior (janela solar 05h30–19h30). Passe o mouse para inspecionar."
              : "Passe o mouse para ver valores exatos e use o zoom para inspecionar quedas."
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
                          <th className="py-2 pr-2">Tensão CC (V)</th>
                          <th className="py-2 pr-2">Corrente CC (A)</th>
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
