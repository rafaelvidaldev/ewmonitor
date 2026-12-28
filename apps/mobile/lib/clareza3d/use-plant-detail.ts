import { useCallback, useEffect, useRef, useState } from "react";
import { mobileFetch } from "../api";

/** Plant-specific snapshots never leak across changes of plant, range or an unmounted screen. */
export function usePlantDetail<T>(plantId: string | undefined, lastTs?: string | null, range: "day" | "month" = "day", enabled = true) {
  type State = { key: string; data: T | null; error: string | null; loading: boolean };
  const key = enabled && plantId ? `${plantId}:${range}` : "";
  const [state, setState] = useState<State>({ key, data: null, loading: Boolean(key), error: null });
  const active = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (!key || !plantId) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 15_000);
    setState(prev => ({ key, data: prev.key === key ? prev.data : null, error: null, loading: true }));
    try {
      const data = await mobileFetch<T>(`/api/plants/${plantId}?range=${range}`, { signal: controller.signal });
      if (active.current === controller && !controller.signal.aborted) setState({ key, data, error: null, loading: false });
    } catch {
      if (active.current === controller && (!controller.signal.aborted || timedOut)) {
        setState(prev => ({ key, data: prev.key === key ? prev.data : null, error: "Não foi possível atualizar os dados.", loading: false }));
      }
    } finally {
      clearTimeout(timeout);

    }
  }, [key, plantId, range]);
  useEffect(() => {
    void load();
    return () => { active.current?.abort(); active.current = null; };
  }, [load, lastTs]);
  const current = state.key === key ? state : { key, data: null, error: null, loading: Boolean(key) };
  return { ...current, reload: load };
}
