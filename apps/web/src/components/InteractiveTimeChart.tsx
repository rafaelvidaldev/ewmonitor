import React, { useMemo, useState } from "react";
import { metric, segmentPoints } from "../lib/telemetry";
export interface InteractiveTimeChartProps {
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

export function InteractiveTimeChart({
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
    () => primary.filter((p): p is { ts: Date; value: number } => p.value !== null && Number.isFinite(p.value) && Number.isFinite(p.ts.getTime())),
    [primary]
  );

  const { windowStartMs, windowEndMs } = useMemo(() => {
    let minT: number;
    let maxT: number;

    if (dayMode) {
      const refDate =
        validPrimary[validPrimary.length - 1]?.ts ?? new Date();
      const dayStart = new Date(refDate);
      dayStart.setHours(0, 0, 0, 0);
      const dayEnd = new Date(dayStart); dayEnd.setDate(dayEnd.getDate()+1);
      minT = dayStart.getTime(); maxT = dayEnd.getTime();
    } else {
      const allTs: number[] = [];
      for (const s of series) {
        for (const p of s.points) {
          if (p.value !== null && Number.isFinite(p.value) && Number.isFinite(p.ts.getTime())) allTs.push(p.ts.getTime());
        }
      }
      if (allTs.length === 0) {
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
        points: segmentPoints(s.points, windowStartMs, windowEndMs, maxGapMs),
      })),
    [series, windowStartMs, windowEndMs, maxGapMs]
  );

  const visiblePrimary = slicedSeries[0]?.points.length ? slicedSeries[0].points : slicedSeries.find(s=>s.points.length)?.points ?? [];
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
    visiblePrimary.length ? visiblePrimary[Math.min(visiblePrimary.length-1,hoverIdx ?? 0)] : null;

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
              aria-pressed={zoom === z}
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

      {totalNonNull < 1 ? (
        <p className="text-xs text-slate-500 py-10 text-center">
          Nenhuma leitura válida no período selecionado.
        </p>
      ) : (
        <div className="relative">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-52 select-none"
            role="group" aria-label={`${title}. Use as setas para consultar os pontos.`} tabIndex={0}
            onFocus={() => setHoverIdx(i=>i ?? 0)}
            onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); setHoverIdx(i=>Math.min(visiblePrimary.length-1, Math.max(0,(i ?? 0) + (e.key === "ArrowLeft" ? -1 : 1)))); } }}
            onPointerMove={(e) => {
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
              if (s.points.length === 0) return null;
              const d = s.points
                .map((p, i) => {
                  const x = timeToX(p.ts.getTime());
                  const y = padT + plotH * (1 - p.value / maxVal);
                  const prev = i > 0 ? s.points[i - 1] : null;
                  const isGap =
                    prev !== null &&
                    p.segment !== prev.segment;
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

            {/* Individual points also represent singleton segments. */}
            {slicedSeries.flatMap(s => s.points.map((p,i) => (s.points[i-1]?.segment !== p.segment && s.points[i+1]?.segment !== p.segment) ?
              <circle key={`${s.id}-${i}`} cx={timeToX(p.ts.getTime())} cy={padT+plotH*(1-p.value/maxVal)} r="3" fill={s.color}/> : null))}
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

          <label className="flex items-center gap-3 text-xs text-slate-300 py-2">
            Explorar registros
            <input aria-label="Explorar registros" type="range" min={0} max={Math.max(0,visiblePrimary.length-1)}
              value={Math.max(0,Math.min(visiblePrimary.length-1,hoverIdx ?? 0))} onChange={e=>setHoverIdx(Number(e.target.value))}
              className="min-w-0 flex-1 accent-sky-400" />
          </label>
          {/* Interactive Tooltip */}
          {hoverAnchorPt && (
            <div aria-live="polite" className="mt-2 rounded-xl bg-[#070B14]/95 border border-white/10 px-3.5 py-2 text-xs flex flex-wrap items-center gap-4 tabular-nums">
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
                      {metric(nearest.value, unit, 2)}{bestDiff > 0 ? ` (hora: ${nearest.ts.toLocaleTimeString("pt-BR", {hour:"2-digit", minute:"2-digit"})})` : ""}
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
                aria-label="Navegar no tempo" className="flex-1 accent-sky-400"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

