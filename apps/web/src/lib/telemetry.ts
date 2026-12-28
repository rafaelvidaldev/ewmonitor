/** Presentation helpers: null/blank/non-finite values are not measurements. */
export type NumericValue = string | number | null | undefined;
export function finiteNumber(value: NumericValue): number | null {
  if (value === null || value === undefined || (typeof value === "string" && !value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
export function nonNegative(value: NumericValue): number | null {
  const n = finiteNumber(value);
  return n !== null && n >= 0 ? n : null;
}
export function percent(value: NumericValue): number | null {
  const n = nonNegative(value);
  return n !== null && n <= 100 ? n : null;
}
export function metric(value: NumericValue, unit: string, digits = 1, scale = 1): string {
  const n = finiteNumber(value);
  return n === null ? "—" : `${(n / scale).toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits })}${unit ? " " + unit : ""}`;
}
export function formatKw(value: NumericValue): string { return metric(nonNegative(value), "kW", 2, 1000); }
export type Freshness = "fresh" | "stale" | "missing" | "future";
export function getFreshness(iso: string | null | undefined, now = Date.now()): Freshness {
  const at = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(at)) return "missing";
  if (at > now + 5 * 60_000) return "future";
  return now - at >= 10 * 60_000 ? "stale" : "fresh";
}
export function isRecent(iso: string | null | undefined, now = Date.now()): boolean {
  return getFreshness(iso, now) === "fresh";
}
export function formatRelativeTime(iso: string | null | undefined, now = Date.now()): string {
  const state = getFreshness(iso, now);
  if (state === "missing") return "sem registro";
  if (state === "future") return "horário inválido";
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso!)) / 60_000));
  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `há ${hours} h` : `há ${Math.floor(hours / 24)} d ${hours % 24} h`;
}
export interface TelemetryMetadata {
  schemaVersion: 2;
  recordedAt: string | null;
  measuredAt: string | null;
  receivedAt: string | null;
  timestampSource: "measurement" | "received" | "unknown";
  recordState: "recent" | "stale" | "offline" | "missing";
  operational: { current: boolean; workMode:string; gridStatus:string };
}
export function latestRecordLabel(p: { telemetry?: TelemetryMetadata | null }): string {
  return p.telemetry?.timestampSource === "measurement" ? "Medição" : p.telemetry?.timestampSource === "received" ? "Recebimento" : "Registro";
}
export interface PlantStatusInput {
  telemetry?: TelemetryMetadata | null;
  work_mode: string | null;
  grid_status: string | null;
  last_ts: string | null;
  has_battery: boolean;
}
export function getPlantStatusMeta(p: PlantStatusInput, now = Date.now()) {
  const freshness = getFreshness(p.last_ts, now);
  if (freshness !== "fresh") {
    return {
      key: "offline", label: freshness === "future" ? "Horário inválido" : freshness === "stale" ? "Desatualizado" : "Sem dados",
      sublabel: freshness === "stale" ? `Último registro ${formatRelativeTime(p.last_ts, now)}` : "Nenhuma leitura válida",
      dotClass: "bg-slate-500", badgeClass: "bg-slate-800/90 text-slate-300 ring-1 ring-white/10", priority: 3,
    };
  }
  if (p.telemetry?.schemaVersion === 2 && !p.telemetry.operational.current) {
    return {
      key: "none", label: "Registro recebido", sublabel: "Horário de medição não confirmado; estado elétrico não verificado",
      dotClass: "bg-sky-500", badgeClass: "bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/25", priority: 4,
    };
  }
  if (p.work_mode !== "offline" && p.work_mode !== "fault" && (p.work_mode === "backup" || p.grid_status === "off")) {
    return {
      key: "backup",
      label: p.has_battery && p.work_mode === "backup" ? "Em backup" : "Sem rede",
      sublabel: "Sem energia da rede elétrica",
      dotClass: "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)] animate-pulse",
      badgeClass: "bg-amber-500/12 text-amber-300 ring-1 ring-amber-500/30",
      priority: 0,
    };
  }
  if (p.work_mode === "fault") {
    return {
      key: "fault",
      label: "Falha",
      sublabel: "Atenção necessária",
      dotClass: "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.7)] animate-pulse",
      badgeClass: "bg-rose-500/12 text-rose-300 ring-1 ring-rose-500/30",
      priority: 1,
    };
  }
  if (p.work_mode === "normal") {
    return {
      key: "normal",
      label: "Operando",
      sublabel: "Operação normal",
      dotClass: "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.55)]",
      badgeClass: "bg-emerald-500/12 text-emerald-300 ring-1 ring-emerald-500/25",
      priority: 2,
    };
  }
  if (p.work_mode === "offline") {
    return {
      key: "offline",
      label: "Sem sinal",
      sublabel: "Sem comunicação",
      dotClass: "bg-slate-500",
      badgeClass: "bg-slate-800/90 text-slate-300 ring-1 ring-white/10",
      priority: 3,
    };
  }
  return {
    key: "none",
    label: "Estado desconhecido",
    sublabel: "Leitura recente; estado não informado",
    dotClass: "bg-slate-600",
    badgeClass: "bg-slate-900 text-slate-400 ring-1 ring-white/10",
    priority: 4,
  };
}


/** Segment explicit missing measurements as well as time gaps; no fake interpolation. */
export function segmentPoints(points: Array<{ ts: Date; value: number | null }>, from: number, to: number, maxGapMs: number) {
  let segment = 0;
  let previous: number | null = null;
  const output: Array<{ ts: Date; value: number; segment: number }> = [];
  for (const p of [...points].sort((a,b)=>a.ts.getTime()-b.ts.getTime())) {
    const t = p.ts.getTime();
    if (!Number.isFinite(t) || p.value === null || !Number.isFinite(p.value)) { segment++; previous = null; continue; }
    if (previous !== null && t - previous > maxGapMs) segment++;
    previous = t;
    if (t >= from && t <= to) output.push({ ts: p.ts, value: p.value, segment });
  }
  return output;
}
