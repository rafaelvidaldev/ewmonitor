import type {
  GridColumnMeta,
  PlantSnapshot,
  Scenario,
  SystemKind,
} from "./types";

export const FLOW_THRESHOLD_KW = 0.05;
export const OFFLINE_TIMEOUT_MS = 30 * 60_000;

export function deriveSystemKind(snapshot: PlantSnapshot): SystemKind {
  if (snapshot.capabilities.hasBattery) return "hibrido";
  if (snapshot.capabilities.microinverter) return "micro";
  return "ongrid";
}

/**
 * Pure deterministic scenario classifier (INSTRUCOES.md §8.3).
 */
export function deriveScenario(s: PlantSnapshot, now: Date): Scenario {
  const age = now.getTime() - s.lastUpdate.getTime();
  if (s.communicationOffline || !Number.isFinite(age) || s.lastUpdate.getTime() <= 0 || age < -5 * 60_000 || age >= OFFLINE_TIMEOUT_MS) {
    return "offline";
  }
  if (s.inverterFault) return "falha";
  if (s.gridAvailable === false) {
    if (!s.capabilities.hasBattery) return "queda";
    return s.pvKw > FLOW_THRESHOLD_KW ? "queda" : "backup";
  }
  if (s.exportLimited) return "gridzero";

  const bat = s.batteryKw ?? 0;
  const grid = s.gridKw;

  if (s.capabilities.hasBattery) {
    if (bat > FLOW_THRESHOLD_KW) return "carregando";
    if (bat < -FLOW_THRESHOLD_KW) {
      return grid !== null && grid < -FLOW_THRESHOLD_KW
        ? "elevado"
        : "descarga";
    }
    if ((s.soc ?? 0) >= 99 && grid !== null && grid > FLOW_THRESHOLD_KW) {
      return "cheia";
    }
  }

  if (s.pvKw <= FLOW_THRESHOLD_KW) return "noite";
  if (grid === null) return "excedente"; // sem medidor: só sabemos que está gerando
  if (grid > FLOW_THRESHOLD_KW) return "excedente";
  if (grid < -FLOW_THRESHOLD_KW) return "insuficiente";
  return "autoconsumo";
}

/**
 * Estimates battery autonomy in rounded whole hours (INSTRUCOES.md §8.4).
 * Returns null if there is not enough real data to compute.
 */
export function estimateAutonomyHours(s: PlantSnapshot): number | null {
  if (!s.capabilities.hasBattery) return null;
  if (s.soc === null || s.soc <= 0) return null;
  const capKwh = s.batteryCapacityKwh ?? null;
  if (capKwh === null || capKwh <= 0) return null;
  const load = s.loadKw;
  if (load === null || load <= FLOW_THRESHOLD_KW) return null;
  const usablePct = Math.max(0, s.soc - 10) / 100;
  const usableKwh = capKwh * usablePct;
  if (usableKwh <= 0) return null;
  return Math.max(1, Math.round(usableKwh / load));
}

/**
 * Computes flow particle animation duration in seconds (INSTRUCOES.md §7.5):
 * normalizado = |kW| / plantKwp * 7.2
 * duracao = clamp(2.3 - normalizado * 0.24, 0.45, 2.3)
 */
export function computeFlowDurationSec(
  powerKw: number,
  plantKwp: number
): number {
  const safeKwp = plantKwp > 0.1 ? plantKwp : 7.2;
  const normalized = (Math.abs(powerKw) / safeKwp) * 7.2;
  const raw = 2.3 - normalized * 0.24;
  return Number(Math.min(2.3, Math.max(0.45, raw)).toFixed(2));
}

/**
 * Formats Brazilian Portuguese decimal/thousands numbers (INSTRUCOES.md §2.5).
 */
export function formatPtBrNumber(value: number, decimals = 1): string {
  const rounded = Number(Math.abs(value).toFixed(decimals));
  const fixed = rounded.toFixed(decimals);
  const [intPart, decPart] = fixed.split(".");
  const withThousands = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const sign = value < 0 && rounded > 0 ? "−" : "";
  return decPart !== undefined
    ? `${sign}${withThousands},${decPart}`
    : `${sign}${withThousands}`;
}

export function formatKwPtBr(kw: number | null): string {
  if (kw === null || !Number.isFinite(kw)) return "—";
  return `${formatPtBrNumber(Math.abs(kw), 1)} kW`;
}

export function formatKwhPtBr(kwh: number | null, decimals = 0): string {
  if (kwh === null || !Number.isFinite(kwh)) return "—";
  return `${formatPtBrNumber(kwh, decimals)} kWh`;
}

export function formatCurrencyPtBr(brl: number | null, decimals = 0): string {
  if (brl === null || !Number.isFinite(brl)) return "—";
  return `R$ ${formatPtBrNumber(brl, decimals)}`;
}

/**
 * Derives label, value and flow color for the "Rede" column of the AGORA card (INSTRUCOES.md §8.5).
 */
export function deriveGridColumnMeta(s: PlantSnapshot): GridColumnMeta {
  if (s.gridAvailable === false) {
    return {
      label: "Sem rede",
      valueText: "—",
      color: "#E5484D",
    };
  }
  if (s.gridKw === null) {
    return {
      label: "Rede",
      valueText: "—",
      color: "#9AA3B8",
    };
  }
  if (s.gridKw > FLOW_THRESHOLD_KW) {
    return {
      label: "Vai p/ rede",
      valueText: formatKwPtBr(s.gridKw),
      color: "#19B37A",
    };
  }
  if (s.gridKw < -FLOW_THRESHOLD_KW) {
    return {
      label: "Vem da rede",
      valueText: formatKwPtBr(s.gridKw),
      color: "#FF7A1A",
    };
  }
  return {
    label: "Rede",
    valueText: formatKwPtBr(0),
    color: "#9AA3B8",
  };
}
