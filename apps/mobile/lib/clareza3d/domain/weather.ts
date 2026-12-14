import type { TimeOfDay, WeatherKind } from "./types";

/**
 * WMO weather code mapping (INSTRUCOES.md §8.2):
 * 0-1 -> sol
 * 2 -> parcial
 * 3 -> nublado
 * 45, 48 -> neblina
 * 51-67, 80-82 -> chuva
 * 95-99 -> tempestade
 * 71-77, 85-86 (snow) -> nublado
 */
export function mapWmoToWeather(wmoCode: number | null | undefined): WeatherKind {
  if (wmoCode === null || wmoCode === undefined || !Number.isFinite(wmoCode)) {
    return "parcial";
  }
  if (wmoCode === 0 || wmoCode === 1) return "sol";
  if (wmoCode === 2) return "parcial";
  if (wmoCode === 3) return "nublado";
  if (wmoCode === 45 || wmoCode === 48) return "neblina";
  if ((wmoCode >= 51 && wmoCode <= 67) || (wmoCode >= 80 && wmoCode <= 82)) {
    return "chuva";
  }
  if (wmoCode >= 95 && wmoCode <= 99) return "tempestade";
  if ((wmoCode >= 71 && wmoCode <= 77) || (wmoCode >= 85 && wmoCode <= 86)) {
    return "nublado";
  }
  return "parcial";
}

/**
 * Fallback weather when no weather provider is configured (INSTRUCOES.md §8.2):
 * `parcial` during the day, `sol` (céu limpo) at night, without temperature in the pill.
 */
export function fallbackWeather(time: TimeOfDay): WeatherKind {
  return time === "noite" ? "sol" : "parcial";
}

export function weatherLabelPtBr(
  weather: WeatherKind,
  time?: TimeOfDay
): string {
  if (time === "noite" && (weather === "sol" || weather === "parcial")) {
    return weather === "sol" ? "Céu limpo" : "Parcialmente nublado";
  }
  switch (weather) {
    case "sol":
      return "Ensolarado";
    case "parcial":
      return "Parcialmente nublado";
    case "nublado":
      return "Nublado";
    case "chuva":
      return "Chuva";
    case "tempestade":
      return "Tempestade";
    case "neblina":
      return "Neblina";
  }
}
