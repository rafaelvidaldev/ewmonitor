import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { mobileFetch } from "./api";

export interface MobilePlant {
  id: string;
  name: string;
  kwp: string | null;
  city: string | null;
  provider?: string | null;
  has_battery: boolean;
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
  setSelectedIdx: (idx: number) => void;
  loading: boolean;
  reloadPlants: () => Promise<void>;
}

const PlantContext = createContext<PlantContextValue>({
  plants: [],
  selectedPlant: null,
  selectedIdx: 0,
  setSelectedIdx: () => {},
  loading: false,
  reloadPlants: async () => {},
});

export function PlantProvider({ children }: { children: React.ReactNode }) {
  const [plants, setPlants] = useState<MobilePlant[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [loading, setLoading] = useState(true);

  const reloadPlants = useCallback(async () => {
    try {
      const res = await mobileFetch<{ plants: MobilePlant[] }>("/api/plants");
      setPlants(res.plants);
      setSelectedIdx((prev) =>
        res.plants.length > 0 && prev >= res.plants.length ? 0 : prev
      );
    } catch {
      // handled gracefully by screens
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reloadPlants();
    const timer = setInterval(() => void reloadPlants(), 30_000);
    return () => clearInterval(timer);
  }, [reloadPlants]);

  const selectedPlant = plants[selectedIdx] ?? null;

  return (
    <PlantContext.Provider
      value={{
        plants,
        selectedPlant,
        selectedIdx,
        setSelectedIdx,
        loading,
        reloadPlants,
      }}
    >
      {children}
    </PlantContext.Provider>
  );
}

export function useSelectedPlant() {
  return useContext(PlantContext);
}
