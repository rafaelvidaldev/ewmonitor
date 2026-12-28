import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { AccessibilityInfo, Platform, useColorScheme } from "react-native";
import * as SecureStore from "expo-secure-store";
import type { PropertyKind } from "../domain/types";
import {
  loadVisualClareza3DFlag,
  saveVisualClareza3DFlag,
  getDefaultVisualClareza3D,
} from "../../feature-flags";
import {
  DARK_PALETTE,
  LIGHT_PALETTE,
  STATUS_COLORS,
  type StatusColors,
  type ThemePalette,
} from "./tokens";

export type ThemePreference = "light" | "dark" | "system";

const PREFS_KEY = "ew_clareza3d_prefs_v1";

interface PersistedPrefs {
  themeMode: ThemePreference;
  economicMode: boolean;
  alertsMuted: boolean;
  propertyByPlant: Record<string, PropertyKind>;
  tariffBrl: number | null;
}

const DEFAULT_PREFS: PersistedPrefs = {
  themeMode: "light",
  economicMode: false,
  alertsMuted: false,
  propertyByPlant: {},
  tariffBrl: null,
};

async function readPrefs(): Promise<PersistedPrefs> {
  try {
    const raw =
      Platform.OS === "web"
        ? window.localStorage.getItem(PREFS_KEY)
        : await SecureStore.getItemAsync(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    return { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<PersistedPrefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}

async function writePrefs(next: PersistedPrefs): Promise<void> {
  const payload = JSON.stringify(next);
  try {
    if (Platform.OS === "web") {
      window.localStorage.setItem(PREFS_KEY, payload);
    } else {
      await SecureStore.setItemAsync(PREFS_KEY, payload);
    }
  } catch {
    // ignore
  }
}

interface ClarezaContextValue {
  visualClareza3D: boolean;
  setVisualClareza3D: (enabled: boolean) => void;
  themeMode: ThemePreference;
  setThemeMode: (mode: ThemePreference) => void;
  isDark: boolean;
  palette: ThemePalette;
  statusColors: Record<"ok" | "warn" | "alert" | "info", StatusColors>;
  economicMode: boolean;
  alertsMuted: boolean;
  setEconomicMode: (v: boolean) => void;
  setAlertsMuted: (v: boolean) => void;
  reduceMotion: boolean;
  getPlantProperty: (plantId: string) => PropertyKind;
  setPlantProperty: (plantId: string, prop: PropertyKind) => void;
  tariffBrl: number | null;
  setTariffBrl: (v: number | null) => void;
}

const ClarezaContext = createContext<ClarezaContextValue>({
  visualClareza3D: getDefaultVisualClareza3D(),
  setVisualClareza3D: () => {},
  themeMode: "light",
  setThemeMode: () => {},
  isDark: false,
  palette: LIGHT_PALETTE,
  statusColors: STATUS_COLORS.light,
  economicMode: false,
  alertsMuted: false,
  setEconomicMode: () => {},
  setAlertsMuted: () => {},
  reduceMotion: false,
  getPlantProperty: () => "casa",
  setPlantProperty: () => {},
  tariffBrl: null,
  setTariffBrl: () => {},
});

export function ClarezaThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [visualClareza3D, setFlag] = useState<boolean>(getDefaultVisualClareza3D);
  const [prefs, setPrefs] = useState<PersistedPrefs>(DEFAULT_PREFS);
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    void loadVisualClareza3DFlag().then(setFlag);
    void readPrefs().then(setPrefs);
    void AccessibilityInfo.isReduceMotionEnabled()
      .then(setReduceMotion)
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener?.(
      "reduceMotionChanged",
      setReduceMotion
    );
    return () => sub?.remove?.();
  }, []);

  const updatePrefs = useCallback(
    (updater: (prev: PersistedPrefs) => PersistedPrefs) => {
      setPrefs((prev) => {
        const next = updater(prev);
        void writePrefs(next);
        return next;
      });
    },
    []
  );

  const setVisualClareza3D = useCallback((enabled: boolean) => {
    setFlag(enabled);
    void saveVisualClareza3DFlag(enabled);
  }, []);

  const setThemeMode = useCallback(
    (themeMode: ThemePreference) => {
      updatePrefs((p) => ({ ...p, themeMode }));
    },
    [updatePrefs]
  );

  const setEconomicMode = useCallback(
    (economicMode: boolean) => {
      updatePrefs((p) => ({ ...p, economicMode }));
    },
    [updatePrefs]
  );

  const setAlertsMuted = useCallback((alertsMuted: boolean) => {
    updatePrefs(p => ({ ...p, alertsMuted }));
  }, [updatePrefs]);

  const getPlantProperty = useCallback(
    (plantId: string): PropertyKind => prefs.propertyByPlant[plantId] ?? "casa",
    [prefs.propertyByPlant]
  );

  const setPlantProperty = useCallback(
    (plantId: string, prop: PropertyKind) => {
      updatePrefs((p) => ({
        ...p,
        propertyByPlant: { ...p.propertyByPlant, [plantId]: prop },
      }));
    },
    [updatePrefs]
  );

  const setTariffBrl = useCallback(
    (tariffBrl: number | null) => {
      updatePrefs((p) => ({ ...p, tariffBrl }));
    },
    [updatePrefs]
  );

  const isDark =
    prefs.themeMode === "dark" ||
    (prefs.themeMode === "system" && systemScheme === "dark");

  const palette = isDark ? DARK_PALETTE : LIGHT_PALETTE;
  const statusColors = isDark ? STATUS_COLORS.dark : STATUS_COLORS.light;

  return (
    <ClarezaContext.Provider
      value={{
        visualClareza3D,
        setVisualClareza3D,
        themeMode: prefs.themeMode,
        setThemeMode,
        isDark,
        palette,
        statusColors,
        economicMode: prefs.economicMode,
        alertsMuted: prefs.alertsMuted,
        setAlertsMuted,
        setEconomicMode,
        reduceMotion,
        getPlantProperty,
        setPlantProperty,
        tariffBrl: prefs.tariffBrl,
        setTariffBrl,
      }}
    >
      {children}
    </ClarezaContext.Provider>
  );
}

export function useClarezaTheme() {
  return useContext(ClarezaContext);
}
