import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "./api";
import type { PlantDetailData } from "../components/PlantDetailView";

type State = { key: string; detail: PlantDetailData | null; loading: boolean; error: string | null };

export function usePlantDetail(token: string | null, plantId: string | null, range: PlantDetailData["range"]) {
  const key = token && plantId ? JSON.stringify([token, plantId, range]) : "";
  const current = useRef(key);
  current.current = key;
  const activeRequest = useRef<AbortController | null>(null);
  const [state, setState] = useState<State>({key: "", detail: null, loading: false, error: null});
  const reload = useCallback(async () => {
    if (!token || !plantId || current.current !== key) return;
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    setState({ key, detail: null, loading: true, error: null });
    const timeout = window.setTimeout(() => controller.abort(), 25_000);
    const isCurrent = () => current.current === key && activeRequest.current === controller;
    try {
      const detail = await apiFetch<PlantDetailData>(`/api/plants/${encodeURIComponent(plantId)}?range=${range}`, { token, signal: controller.signal });
      if (isCurrent() && !controller.signal.aborted && detail.plant.id === plantId && detail.range === range) setState({ key, detail, loading: false, error: null });
      else if (isCurrent()) setState({ key, detail: null, loading: false, error: "Resposta de telemetria inválida ou fora do prazo." });
    } catch (err) {
      if (isCurrent()) setState({ key, detail: null, loading: false, error: controller.signal.aborted ? "Tempo limite ao carregar usina." : err instanceof Error ? err.message : "Erro ao consultar usina." });
    } finally {
      window.clearTimeout(timeout);
      if (activeRequest.current === controller) activeRequest.current = null;
    }
  }, [key, token, plantId, range]);
  useEffect(() => {
    void reload();
    return () => { activeRequest.current?.abort(); activeRequest.current = null; };
  }, [reload]);
  return {
    detail: key && state.key === key ? state.detail : null,
    loading: Boolean(key) && (state.key !== key || state.loading),
    error: state.key === key ? state.error : null,
    reload,
  };
}
