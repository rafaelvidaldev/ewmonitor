import React, { useEffect, useMemo, useState } from "react";

export interface TvPlantRow {
  id: string;
  name: string;
  kwp: string | null;
  kind: "on_grid" | "hybrid";
  has_battery: boolean;
  city: string | null;
  provider: string | null;
  last_ts: string | null;
  pv_w: string | null;
  battery_soc: string | null;
  grid_voltage_v: string | null;
  grid_status: string | null;
  work_mode: string | null;
  today_kwh: string | null;
  month_kwh?: string | null;
  total_kwh?: string | null;
}

export interface TvAlertRow {
  id: string;
  plant_name?: string | null;
  type: string;
  severity: "info" | "media" | "alta";
  status: "aberto" | "reconhecido" | "resolvido";
  opened_at: string;
}

interface TvDashboardProps {
  plants: TvPlantRow[];
  alerts: TvAlertRow[];
  alertsMuted?: boolean;
  lastSyncedAt: Date | null;
  onRefresh: () => Promise<void>;
  onCollectNow: () => Promise<void>;
  collecting: boolean;
  onExit: () => void;
}

const PAGE_SIZE = 12;
const PAGE_ROTATE_MS = 12_000;
const AUTO_REFRESH_MS = 60_000;

function getTvStatus(p: TvPlantRow) {
  const ts = p.last_ts ? new Date(p.last_ts).getTime() : NaN;
  if (!Number.isFinite(ts) || ts > Date.now() + 5 * 60_000 || Date.now() - ts >= 10 * 60_000) {
    return { key: "offline", label: Number.isFinite(ts) ? "DESATUALIZADO" : "SEM DADOS",
      sub: "Sem leitura recente", cardBorder: "border-white/[0.06] bg-[#0B1120]/75 backdrop-blur-md opacity-80",
      dot: "bg-slate-500", badge: "bg-slate-800 text-slate-400", priority: 3 };
  }
  if (p.work_mode === "backup" || p.grid_status === "off") {
    return {
      key: "backup",
      label: p.has_battery && p.work_mode === "backup" ? "EM BACKUP" : "SEM REDE",
      sub: "Sem energia da rede elétrica",
      cardBorder: "border-amber-400/70 bg-amber-500/10",
      dot: "bg-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.9)] animate-pulse",
      badge: "bg-amber-500/20 text-amber-200",
      priority: 0,
    };
  }
  if (p.work_mode === "fault") {
    return {
      key: "fault",
      label: "FALHA",
      sub: "Verificar inversor",
      cardBorder: "border-rose-500/70 bg-rose-500/10",
      dot: "bg-rose-500 shadow-[0_0_12px_rgba(244,63,94,0.9)] animate-pulse",
      badge: "bg-rose-500/20 text-rose-200",
      priority: 1,
    };
  }
  if (p.work_mode === "normal") {
    return {
      key: "normal",
      label: "ONLINE",
      sub: "Operação normal",
      cardBorder: "border-white/[0.1] bg-[#0F172A]/80 backdrop-blur-md",
      dot: "bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.7)]",
      badge: "bg-emerald-500/15 text-emerald-300",
      priority: 2,
    };
  }
  return {
    key: "offline",
    label: "SEM SINAL",
    sub: "Sem comunicação",
    cardBorder: "border-white/[0.06] bg-[#0B1120]/75 backdrop-blur-md opacity-80",
    dot: "bg-slate-500",
    badge: "bg-slate-800 text-slate-400",
    priority: 3,
  };
}

export function TvDashboard({
  plants,
  alerts,
  alertsMuted = false,
  lastSyncedAt,
  onRefresh,
  onCollectNow,
  collecting,
  onExit,
}: TvDashboardProps) {
  const [clock, setClock] = useState(() => new Date());
  const [page, setPage] = useState(0);
  const [paused, setPaused] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(
    Boolean(document.fullscreenElement)
  );

  // Live 1-second clock
  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Auto-refresh data every 60s
  useEffect(() => {
    const t = setInterval(() => {
      void onRefresh();
    }, AUTO_REFRESH_MS);
    return () => clearInterval(t);
  }, [onRefresh]);

  // ESC exits TV mode
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.fullscreenElement) {
        onExit();
      }
    };
    const onFsChange = () =>
      setIsFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onFsChange);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onFsChange);
    };
  }, [onExit]);

  const sortedPlants = useMemo(() => {
    return [...plants].sort((a, b) => {
      const pa = getTvStatus(a).priority;
      const pb = getTvStatus(b).priority;
      if (pa !== pb) return pa - pb;
      return Number(b.pv_w ?? -1) - Number(a.pv_w ?? -1);
    });
  }, [plants, clock]);

  const totalPages = Math.max(1, Math.ceil(sortedPlants.length / PAGE_SIZE));

  // Auto-rotate pages every 12s when not paused
  useEffect(() => {
    if (paused || totalPages <= 1) return;
    const t = setInterval(() => {
      setPage((prev) => (prev + 1) % totalPages);
    }, PAGE_ROTATE_MS);
    return () => clearInterval(t);
  }, [paused, totalPages]);

  const safePage = page % totalPages;
  const visiblePlants = sortedPlants.slice(
    safePage * PAGE_SIZE,
    safePage * PAGE_SIZE + PAGE_SIZE
  );

  const stats = useMemo(() => {
    let online = 0;
    let backup = 0;
    let fault = 0;
    let offline = 0;
    let totalPvW = 0;
    let maxPvW = 1;
    let totalTodayKwh = 0;
    let totalMonthKwh = 0;
    let generating = 0;
    let powerCount = 0;
    let dailyCount = 0;
    let monthCount = 0;

    for (const p of plants) {
      const st = getTvStatus(p).key;
      if (st === "normal") online += 1;
      else if (st === "backup") backup += 1;
      else if (st === "fault") fault += 1;
      else offline += 1;

      const pv = Number(p.pv_w ?? 0);
      if (st !== "offline" && p.pv_w !== null && p.pv_w !== "" && Number.isFinite(pv) && pv >= 0) {
        totalPvW += pv;
        powerCount += 1;
        if (pv > 0) generating += 1;
        if (pv > maxPvW) maxPvW = pv;
      }
      const d = Number(p.today_kwh ?? 0);
      if (p.today_kwh !== null && p.today_kwh !== "" && Number.isFinite(d) && d >= 0) { dailyCount++; totalTodayKwh += d; }

      const m = Number(p.month_kwh ?? 0);
      if (p.month_kwh !== null && p.month_kwh !== undefined && p.month_kwh !== "" && Number.isFinite(m) && m >= 0) { monthCount++; totalMonthKwh += m; }
    }

    const criticalPlants = sortedPlants.filter((p) => {
      const k = getTvStatus(p).key;
      return k === "backup" || k === "fault";
    });
    const openAlerts = alerts.filter((a) => a.status !== "resolvido");

    return {
      total: plants.length,
      online,
      backup,
      fault,
      offline,
      totalPvKw: totalPvW / 1000,
      maxPvW,
      totalTodayKwh,
      totalMonthMwh: totalMonthKwh / 1000,
      generating,
      powerCount, dailyCount, monthCount,
      criticalPlants,
      openAlertsCount: openAlerts.length,
    };
  }, [plants, sortedPlants, alerts, clock]);

  const onlinePct =
    stats.total > 0 ? Math.round((stats.online / stats.total) * 100) : 0;

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // ignore if browser blocks fullscreen
    }
  }

  return (
    <div className="min-h-screen w-full ew-bg-solar-tv text-slate-100 flex flex-col justify-between p-6 lg:p-8 select-none">
      {/* Top TV Header */}
      <header className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
        <div className="flex items-center gap-6">
          <img
            src="/logos/logo-dark.png"
            alt="EnergieWende Energia Solar"
            className="h-12 lg:h-14 w-auto object-contain"
          />
          <div className="pl-6 border-l border-white/[0.1]">
            <span className="px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              Central Solar Ao Vivo
            </span>
            <p className="text-sm text-slate-400 mt-1.5">
              Videira / SC •{" "}
              {lastSyncedAt
                ? `Última atualização às ${lastSyncedAt.toLocaleTimeString(
                    "pt-BR",
                    { hour: "2-digit", minute: "2-digit" }
                  )}`
                : "Conectado"}
            </p>
          </div>
        </div>

        {/* Live Clock */}
        <div className="text-right tabular-nums">
          <div className="text-4xl lg:text-5xl font-extrabold tracking-tight text-white">
            {clock.toLocaleTimeString("pt-BR", {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            })}
          </div>
          <div className="text-sm text-slate-400 capitalize mt-0.5">
            {clock.toLocaleDateString("pt-BR", {
              weekday: "long",
              day: "2-digit",
              month: "long",
            })}
          </div>
        </div>
      </header>

      {/* Critical Alert Strip (Backup / Fault) */}
      {!alertsMuted && stats.criticalPlants.length > 0 && (
        <div className="mt-5 rounded-2xl bg-amber-500/15 border-2 border-amber-400/70 px-6 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <span className="h-4 w-4 rounded-full bg-amber-400 animate-ping" />
            <div>
              <div className="text-xl font-extrabold text-amber-200">
                ATENÇÃO: {stats.criticalPlants.length} usina(s) sem rede ou
                falha
              </div>
              <div className="text-sm text-amber-100/90 mt-0.5">
                {stats.criticalPlants
                  .slice(0, 5)
                  .map(
                    (p) =>
                      `${p.name}${
                        p.battery_soc
                          ? ` (${Math.round(Number(p.battery_soc))}%)`
                          : ""
                      }`
                  )
                  .join("  •  ")}
              </div>
            </div>
          </div>
          <span className="text-xs font-bold uppercase tracking-widest px-3 py-1.5 rounded-lg bg-amber-400 text-slate-950">
            Prioridade Alta
          </span>
        </div>
      )}

      {/* 4 Giant TV Macro-KPIs */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-5 my-6 tabular-nums">
        <div className="rounded-3xl bg-[#0F172A]/80 backdrop-blur-md border border-white/[0.1] p-6">
          <p className="text-sm font-semibold uppercase tracking-wider text-slate-400">
            Potência Solar Agora
          </p>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-5xl lg:text-6xl font-extrabold tracking-tight text-sky-400">
              {stats.powerCount ? stats.totalPvKw.toFixed(1) : "—"}
            </span>
            <span className="text-2xl font-bold text-sky-300/80">kW</span>
          </div>
          <p className="mt-2 text-sm text-slate-400">
            {stats.powerCount} de {stats.total} usinas com potência atualizada
          </p>
        </div>

        <div className="rounded-3xl bg-[#0F172A]/80 backdrop-blur-md border border-white/[0.1] p-6">
          <p className="text-sm font-semibold uppercase tracking-wider text-slate-400">
            Geração Hoje
          </p>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-5xl lg:text-6xl font-extrabold tracking-tight text-emerald-400">
              {stats.dailyCount ? stats.totalTodayKwh.toFixed(0) : "—"}
            </span>
            <span className="text-2xl font-bold text-emerald-300/80">kWh</span>
          </div>
          <p className="mt-2 text-sm text-slate-400">
            Acumulado do dia nas usinas
          </p>
        </div>

        <div className="rounded-3xl bg-[#0F172A]/80 backdrop-blur-md border border-white/[0.1] p-6">
          <p className="text-sm font-semibold uppercase tracking-wider text-slate-400">
            Geração no Mês
          </p>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-5xl lg:text-6xl font-extrabold tracking-tight text-white">
              {stats.monthCount ? stats.totalMonthMwh.toFixed(2) : "—"}
            </span>
            <span className="text-2xl font-bold text-slate-400">MWh</span>
          </div>
          <p className="mt-2 text-sm text-slate-400">
            Energia limpa produzida no mês
          </p>
        </div>

        <div className="rounded-3xl bg-[#0F172A]/80 backdrop-blur-md border border-white/[0.1] p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold uppercase tracking-wider text-slate-400">
              Status das Usinas
            </p>
            <span className="text-lg font-extrabold text-emerald-400">
              {onlinePct}%
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-3">
            <span className="text-5xl font-extrabold text-white">
              {stats.online}
            </span>
            <span className="text-base text-slate-400">
              online • {stats.offline} sem sinal
            </span>
          </div>
          <div className="mt-3 h-3 w-full rounded-full bg-slate-800 overflow-hidden flex">
            <div
              className="h-full bg-emerald-400"
              style={{ width: `${onlinePct}%` }}
            />
            <div
              className="h-full bg-amber-400"
              style={{
                width: `${
                  stats.total ? Math.round((stats.backup / stats.total) * 100) : 0
                }%`,
              }}
            />
            <div
              className="h-full bg-rose-500"
              style={{
                width: `${
                  stats.total ? Math.round((stats.fault / stats.total) * 100) : 0
                }%`,
              }}
            />
          </div>
        </div>
      </section>

      {/* Plants Wallboard Grid (auto-paginated for 16:9 TV) */}
      <section className="flex-1 flex flex-col justify-between gap-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {visiblePlants.map((p) => {
            const st = getTvStatus(p);
            const pvW = st.key === "offline" ? 0 : Number(p.pv_w ?? 0);
            const pvKw = pvW / 1000;
            const barPct =
              pvW > 0 ? Math.max(6, Math.round((pvW / stats.maxPvW) * 100)) : 0;

            return (
              <div
                key={p.id}
                className={`rounded-2xl border p-5 flex flex-col justify-between gap-3 ${st.cardBorder}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-lg font-bold text-white truncate">
                      {p.name}
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5 truncate">
                      <span className="capitalize">{p.provider ?? "—"}</span>
                      {p.kwp ? ` • ${Number(p.kwp).toFixed(1)} kWp` : ""}
                      {p.has_battery ? " • Híbrida" : ""}
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 ${st.badge}`}
                  >
                    <span className={`h-2 w-2 rounded-full ${st.dot}`} />
                    {st.label}
                  </span>
                </div>

                <div className="space-y-2 tabular-nums">
                  <div className="flex items-baseline justify-between">
                    <span className="text-3xl font-extrabold text-sky-300">
                      {st.key === "offline" || p.pv_w === null ? "—" : `${pvKw.toFixed(2)} kW`}
                    </span>
                    {st.key !== "offline" && p.has_battery && p.battery_soc && (
                      <span className="text-sm font-bold text-emerald-300 bg-emerald-500/15 px-2.5 py-0.5 rounded-lg">
                        🔋 {Math.round(Number(p.battery_soc))}%
                      </span>
                    )}
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-800/90 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-400"
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs text-slate-400 pt-2 border-t border-white/[0.06] tabular-nums">
                  <span>
                    Hoje:{" "}
                    <strong className="text-emerald-300">
                      {p.today_kwh
                        ? `${Number(p.today_kwh).toFixed(1)} kWh`
                        : "—"}
                    </strong>
                  </span>
                  <span>
                    Mês:{" "}
                    <strong className="text-slate-200">
                      {p.month_kwh
                        ? `${Number(p.month_kwh).toFixed(0)} kWh`
                        : "—"}
                    </strong>
                  </span>
                  <span>
                    {p.grid_voltage_v
                      ? `${Number(p.grid_voltage_v).toFixed(0)} V`
                      : "—"}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* TV Bottom Controls & Pagination */}
        <footer className="pt-4 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-4 text-xs text-slate-400">
          <div className="flex items-center gap-3">
            <span>
              Página{" "}
              <strong className="text-white tabular-nums">
                {safePage + 1} / {totalPages}
              </strong>
            </span>
            {totalPages > 1 && (
              <div className="flex items-center gap-1.5">
                {Array.from({ length: totalPages }).map((_, i) => (
                  <button
                    key={i}
                    onClick={() => setPage(i)}
                    className={`h-2 rounded-full transition-all ${
                      i === safePage
                        ? "w-7 bg-emerald-400"
                        : "w-2 bg-slate-700 hover:bg-slate-500"
                    }`}
                    aria-label={`Página ${i + 1}`}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setPaused((p) => !p)}
              className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 transition"
            >
              {paused ? "▶ Retomar rotação" : "⏸ Pausar rotação"}
            </button>
            <button
              onClick={() => void onCollectNow()}
              disabled={collecting}
              className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-semibold transition"
            >
              {collecting ? "Coletando..." : "↻ Coletar agora"}
            </button>
            <button
              onClick={() => void toggleFullscreen()}
              className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 transition"
            >
              {isFullscreen ? "⤢ Sair tela cheia" : "⛶ Tela cheia"}
            </button>
            <button
              onClick={onExit}
              className="px-3 py-1.5 rounded-lg border border-white/10 hover:bg-white/[0.08] text-slate-300 transition"
            >
              Voltar ao painel
            </button>
          </div>

          <span className="hidden xl:inline text-slate-500">
            ApexCode • www.apexcode.dev.br
          </span>
        </footer>
      </section>
    </div>
  );
}
