import * as SunCalcNs from "suncalc";
import type { TimeOfDay } from "./types";

const SunCalc =
  (SunCalcNs as unknown as { default?: typeof SunCalcNs }).default ?? SunCalcNs;

const TWILIGHT_WINDOW_MS = 45 * 60_000;

/**
 * Computes solar time-of-day window locally from lat/lon (INSTRUCOES.md §8.2):
 * - amanhecer = sunrise ± 45 min
 * - por = sunset ± 45 min
 * - noite = outside sun period
 * - dia = daytime
 */
export function deriveTimeOfDay(lat: number, lon: number, now: Date): TimeOfDay {
  const times = SunCalc.getTimes(now, lat, lon);
  const sunriseMs = times.sunrise?.getTime();
  const sunsetMs = times.sunset?.getTime();

  if (!sunriseMs || !sunsetMs || Number.isNaN(sunriseMs) || Number.isNaN(sunsetMs)) {
    const h = now.getHours();
    if (h >= 5 && h < 7) return "amanhecer";
    if (h >= 17 && h < 19) return "por";
    if (h >= 7 && h < 17) return "dia";
    return "noite";
  }

  const nowMs = now.getTime();
  if (Math.abs(nowMs - sunriseMs) <= TWILIGHT_WINDOW_MS) {
    return "amanhecer";
  }
  if (Math.abs(nowMs - sunsetMs) <= TWILIGHT_WINDOW_MS) {
    return "por";
  }
  if (nowMs > sunriseMs + TWILIGHT_WINDOW_MS && nowMs < sunsetMs - TWILIGHT_WINDOW_MS) {
    return "dia";
  }
  return "noite";
}

export function getSunriseLabel(lat: number, lon: number, now: Date): string {
  const times = SunCalc.getTimes(now, lat, lon);
  const sunrise = times.sunrise;
  if (!sunrise || Number.isNaN(sunrise.getTime())) {
    return "06:15";
  }
  // Format in local Brazil timezone if running in UTC
  const formatter = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return formatter.format(sunrise);
}
