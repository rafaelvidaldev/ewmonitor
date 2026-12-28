export function readingFreshness(iso: string | null | undefined, now = Date.now()) {
  const ts = iso ? new Date(iso).getTime() : NaN;
  if (!Number.isFinite(ts) || ts > now + 5 * 60_000 || ts <= 0) {
    return { state: "missing" as const, text: "Sem dados de coleta" };
  }
  const minutes = Math.max(0, Math.floor((now - ts) / 60_000));
  const age = minutes < 1 ? "agora" : minutes < 60 ? `há ${minutes} min`
    : minutes < 1440 ? `há ${Math.floor(minutes / 60)}h ${minutes % 60}min`
    : `há ${Math.floor(minutes / 1440)}d ${Math.floor(minutes % 1440 / 60)}h`;
  return { state: minutes >= 30 ? "offline" as const : minutes >= 10 ? "stale" as const : "fresh" as const,
    text: `Última leitura: ${age}` };
}
