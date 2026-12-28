import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { mobileFetch } from "./api";
import type { MobileTelemetryV2 } from "./clareza3d/domain/telemetry-view";
import { resolveSelectedPlantId } from "./clareza3d/domain/monitoring-view";

export interface MobilePlant {
  id: string;
  name: string;
  kwp: string | null;
  city: string | null;
  timezone?: string | null;
  telemetry?: MobileTelemetryV2;
  provider?: string | null;
  has_battery: boolean;
  kind?: string | null;
  capabilities?: { hasBattery: boolean; hasMeter: boolean; microinverter: boolean; exportMode?: "unrestricted" | "zero_export" | "limited" | null };
  export_mode?: "unrestricted" | "zero_export" | "limited" | null;
  property_type?: "casa" | "solo" | "galpao" | null;
  system_type?: "on_grid" | "hybrid" | "micro" | null;
  has_meter?: boolean | null;
  pv_w: string | null;
  load_w: string | null;
  grid_w: string | null;
  battery_w: string | null;
  battery_soc: string | null;
  grid_status: "on" | "off" | "unknown" | null;
  work_mode: "normal" | "backup" | "offline" | "fault" | "unknown" | null;
  today_kwh: string | null;
  month_kwh?: string | null;
  total_kwh?: string | null;
  lat?: number | null;
  lng?: number | null;
  last_ts: string | null;
  open_alert_count?: number;
}

interface PlantContextValue {
  plants: MobilePlant[];
  selectedPlant: MobilePlant | null;
  selectedIdx: number;
  selectedId: string | null;
  setSelectedId: (id: string) => void;
  setSelectedIdx: (idx: number) => void;
  loading: boolean;
  reloadPlants: () => Promise<void>;
  reloadLivePlant: (id: string) => Promise<void>;
  refreshError: string | null;
}

const PlantContext = createContext<PlantContextValue>({
  plants: [],
  selectedPlant: null,
  selectedIdx: 0,
  selectedId: null,
  setSelectedId: () => {},
  setSelectedIdx: () => {},
  loading: false,
  reloadPlants: async () => {},
  reloadLivePlant: async () => {},
  refreshError: null,
});

export function PlantProvider({ children }: { children: React.ReactNode }) {
  const [plants, setPlants] = useState<MobilePlant[]>([]);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const listInFlight = useRef<Promise<void> | null>(null);
  const liveInFlight = useRef(new Map<string, Promise<void>>());
  const isOlder = (incoming: string | null, current: string | null) =>
    incoming !== null && current !== null && new Date(incoming).getTime() < new Date(current).getTime();

  const reloadPlants = useCallback(() => {
    if (listInFlight.current) return listInFlight.current;
    const task = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      try {
        const res = await mobileFetch<{ plants: MobilePlant[] }>("/api/plants", { signal: controller.signal });
        setPlants((prev) => res.plants.map((p) => {
          const old = prev.find((x) => x.id === p.id);
          return old && isOlder(p.last_ts, old.last_ts) ? old : p;
        }));
        setSavedId((prev) => resolveSelectedPlantId(res.plants, prev));
        setRefreshError(null);
      } catch {
        setRefreshError("Não foi possível atualizar. Exibindo a última leitura disponível.");
      } finally {
        clearTimeout(timer);
        setLoading(false);
        listInFlight.current = null;
      }
    })();
    listInFlight.current = task;
    return task;
  }, []);

  const reloadLivePlant = useCallback((id: string) => {
    const pending = liveInFlight.current.get(id);
    if (pending) return pending;
    const task = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12_000);
      try {
        const res = await mobileFetch<{ plant: Pick<MobilePlant, "id" | "last_ts" | "telemetry" | "pv_w" | "load_w" | "grid_w" | "battery_w" | "battery_soc" | "grid_status" | "work_mode"> }>(
          `/api/plants/${id}/live`, { signal: controller.signal }
        );
        setPlants((prev) => prev.map((p) => p.id !== id || isOlder(res.plant.last_ts, p.last_ts)
          ? p : { ...p, ...res.plant, telemetry: res.plant.telemetry }));
        setRefreshError(null);
      } catch {
        setRefreshError("Não foi possível atualizar. Exibindo a última leitura disponível.");
      } finally {
        clearTimeout(timer);
        liveInFlight.current.delete(id);
      }
    })();
    liveInFlight.current.set(id, task);
    return task;
  }, []);

  useEffect(() => {
    void reloadPlants();
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void reloadPlants();
    }, 30_000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void reloadPlants();
    });
    return () => { clearInterval(timer); sub.remove(); };
  }, [reloadPlants]);

  const selectedId = resolveSelectedPlantId(plants, savedId);
  const selectedPlant = plants.find(p => p.id === selectedId) ?? null;
  const selectedIdx = Math.max(0, plants.findIndex(p => p.id === selectedId));
  const setSelectedId = (id: string) => setSavedId(resolveSelectedPlantId(plants, id));
  const setSelectedIdx = (idx: number) => { if (plants[idx]) setSavedId(plants[idx].id); };

  return (
    <PlantContext.Provider
      value={{
        plants,
        selectedPlant,
        selectedIdx,
        selectedId,
        setSelectedId,
        setSelectedIdx,
        loading,
        reloadPlants,
        reloadLivePlant,
        refreshError,
      }}
    >
      {children}
    </PlantContext.Provider>
  );
}

export function useSelectedPlant() {
  return useContext(PlantContext);
}
