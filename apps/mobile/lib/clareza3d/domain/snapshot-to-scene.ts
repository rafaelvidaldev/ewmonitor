import type { PlantSnapshot, SceneProps, TimeOfDay, WeatherKind } from "./types";
import {
  deriveScenario,
  deriveSystemKind,
  formatPtBrNumber,
} from "./scenario";
import { propertyShortLabel } from "./texts";
import { weatherLabelPtBr } from "./weather";

/**
 * Converts a `PlantSnapshot` + real weather + real solar time into `SceneProps`.
 */
export function buildSceneProps(
  snapshot: PlantSnapshot,
  weather: WeatherKind,
  time: TimeOfDay,
  now: Date
): SceneProps {
  const scenario = deriveScenario(snapshot, now);
  const system = deriveSystemKind(snapshot);

  // Check if any module in microinverter array is >35% below median
  let weakModuleIndex: number | null = null;
  if (
    snapshot.capabilities.perModule &&
    snapshot.modules &&
    snapshot.modules.length >= 2
  ) {
    const sorted = [...snapshot.modules]
      .map((m) => m.watts)
      .sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    if (median > 50) {
      const weak = snapshot.modules.find((m) => m.watts < median * 0.65);
      if (weak) weakModuleIndex = weak.index;
    }
  }

  return {
    property: snapshot.property,
    system,
    weather,
    time,
    pvKw: snapshot.pvKw,
    loadKw: snapshot.capabilities.hasMeter ? snapshot.loadKw : null,
    gridKw: snapshot.capabilities.hasMeter ? snapshot.gridKw : null,
    batteryKw: snapshot.capabilities.hasBattery ? snapshot.batteryKw : null,
    soc: snapshot.capabilities.hasBattery ? snapshot.soc : null,
    flags: {
      gridOff: snapshot.gridAvailable === false,
      fault: Boolean(snapshot.inverterFault) || scenario === "falha",
      offline: scenario === "offline",
      limited: snapshot.exportLimited || scenario === "gridzero",
      weakModuleIndex,
    },
    plantKwp: snapshot.kwp,
    showChips: true,
  };
}

/**
 * Screen reader description of the scene (INSTRUCOES.md §7.10).
 * Example: "Casa: solar 6,8 kW, consumo 2,1 kW, ensolarado"
 */
export function buildSceneAccessibilityLabel(
  snapshot: PlantSnapshot,
  weather: WeatherKind,
  options?: { weatherKnown?: boolean }
): string {
  const label = propertyShortLabel(snapshot.property);
  const solarTxt = `${formatPtBrNumber(snapshot.pvKw, 1)} kW`;
  const loadTxt =
    snapshot.capabilities.hasMeter && snapshot.loadKw !== null
      ? `, consumo ${formatPtBrNumber(snapshot.loadKw, 1)} kW`
      : "";
  const wTxt = weatherLabelPtBr(weather).toLowerCase();
  return `${label}: solar ${solarTxt}${loadTxt}${options?.weatherKnown === false ? "" : `, ${wTxt}`}`;
}
