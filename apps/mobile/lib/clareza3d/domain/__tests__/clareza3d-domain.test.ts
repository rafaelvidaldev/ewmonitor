import { describe, expect, it } from "vitest";
import {
  adaptApiPlantToSnapshot,
  normalizeBatteryKwByProvider,
  normalizeGridKwByProvider,
} from "../adapters";
import {
  computeFlowDurationSec,
  deriveGridColumnMeta,
  deriveScenario,
  deriveSystemKind,
  estimateAutonomyHours,
  formatCurrencyPtBr,
  formatKwhPtBr,
  formatKwPtBr,
  formatPtBrNumber,
} from "../scenario";
import { buildSceneAccessibilityLabel, buildSceneProps } from "../snapshot-to-scene";
import { deriveTimeOfDay, getSunriseLabel } from "../sun-time";
import { buildScenarioCopy } from "../texts";
import type { PlantSnapshot } from "../types";
import { fallbackWeather, mapWmoToWeather } from "../weather";

function makeSnapshot(overrides: Partial<PlantSnapshot> = {}): PlantSnapshot {
  return {
    plantId: "p-1",
    name: "Casa Família Silva",
    city: "Videira, SC",
    kwp: 7.2,
    property: "casa",
    capabilities: {
      hasMeter: true,
      hasBattery: false,
      perModule: false,
      microinverter: false,
      exportLimit: false,
    },
    pvKw: 5.0,
    loadKw: 2.0,
    gridKw: 3.0,
    batteryKw: null,
    soc: null,
    batteryCapacityKwh: 10,
    gridAvailable: true,
    inverterFault: null,
    exportLimited: false,
    lastUpdate: new Date("2026-12-14T13:30:00Z"),
    lat: -27.008,
    lon: -51.152,
    ...overrides,
  };
}

const NOW = new Date("2026-12-14T13:40:00Z"); // 10:40 BRT

describe("Clareza 3D domain — deriveScenario (all 13 scenarios + boundaries)", () => {
  it("1. excedente: pv > 0.05 and grid > 0.05", () => {
    const s = makeSnapshot({ pvKw: 6.8, loadKw: 2.1, gridKw: 4.7 });
    expect(deriveScenario(s, NOW)).toBe("excedente");
    const copy = buildScenarioCopy("excedente", s, { now: NOW });
    expect(copy.tone).toBe("ok");
    expect(copy.title).toBe("Tudo certo");
    expect(copy.nowSentence).toContain("4,7 kW");
  });

  it("2. insuficiente: pv > 0.05 and grid < -0.05", () => {
    const s = makeSnapshot({ pvKw: 2.4, loadKw: 4.6, gridKw: -2.2 });
    expect(deriveScenario(s, NOW)).toBe("insuficiente");
    const copy = buildScenarioCopy("insuficiente", s, { now: NOW });
    expect(copy.tone).toBe("ok");
    expect(copy.nowSentence).toContain("2,2 kW");
  });

  it("3. autoconsumo: pv > 0.05 and |grid| <= 0.05", () => {
    const s = makeSnapshot({ pvKw: 3.1, loadKw: 3.1, gridKw: 0.05 });
    expect(deriveScenario(s, NOW)).toBe("autoconsumo");
    expect(
      deriveScenario(makeSnapshot({ pvKw: 3.1, loadKw: 3.1, gridKw: -0.05 }), NOW)
    ).toBe("autoconsumo");
  });

  it("4. noite: pv <= 0.05", () => {
    const s = makeSnapshot({ pvKw: 0.05, loadKw: 1.2, gridKw: -1.15 });
    expect(deriveScenario(s, NOW)).toBe("noite");
    const copy = buildScenarioCopy("noite", s, { now: NOW, sunriseLabel: "05:32" });
    expect(copy.nowSentence).toContain("05:32");
  });

  it("5. carregando: hybrid with batteryKw > 0.05", () => {
    const s = makeSnapshot({
      capabilities: {
        hasMeter: true,
        hasBattery: true,
        perModule: false,
        microinverter: false,
        exportLimit: false,
      },
      pvKw: 6.2,
      loadKw: 1.8,
      batteryKw: 4.4,
      gridKw: 0,
      soc: 62,
    });
    expect(deriveScenario(s, NOW)).toBe("carregando");
    const copy = buildScenarioCopy("carregando", s, { now: NOW });
    expect(copy.title).toBe("Carregando a bateria");
    expect(copy.nowSentence).toContain("62%");
  });

  it("6. cheia: hybrid with soc >= 99 and grid > 0.05", () => {
    const s = makeSnapshot({
      capabilities: {
        hasMeter: true,
        hasBattery: true,
        perModule: false,
        microinverter: false,
        exportLimit: false,
      },
      pvKw: 6.5,
      loadKw: 1.9,
      batteryKw: 0.02,
      gridKw: 4.6,
      soc: 100,
    });
    expect(deriveScenario(s, NOW)).toBe("cheia");
    expect(buildScenarioCopy("cheia", s, { now: NOW }).title).toBe("Bateria cheia");
  });

  it("7. descarga: hybrid with batteryKw < -0.05 and grid >= -0.05", () => {
    const s = makeSnapshot({
      capabilities: {
        hasMeter: true,
        hasBattery: true,
        perModule: false,
        microinverter: false,
        exportLimit: false,
      },
      pvKw: 0,
      loadKw: 1.0,
      batteryKw: -1.0,
      gridKw: 0,
      soc: 70,
      batteryCapacityKwh: 10,
    });
    expect(deriveScenario(s, NOW)).toBe("descarga");
    expect(estimateAutonomyHours(s)).toBe(6);
    expect(buildScenarioCopy("descarga", s, { now: NOW }).nowSentence).toContain(
      "cerca de 6 horas"
    );
  });

  it("8. elevado: hybrid discharging AND importing from grid", () => {
    const s = makeSnapshot({
      capabilities: {
        hasMeter: true,
        hasBattery: true,
        perModule: false,
        microinverter: false,
        exportLimit: false,
      },
      pvKw: 4.0,
      loadKw: 9.5,
      batteryKw: -3.0,
      gridKw: -2.5,
      soc: 48,
    });
    expect(deriveScenario(s, NOW)).toBe("elevado");
    expect(buildScenarioCopy("elevado", s, { now: NOW }).tone).toBe("warn");
  });

  it("9. queda: gridAvailable === false and pv > 0.05", () => {
    const s = makeSnapshot({
      capabilities: {
        hasMeter: true,
        hasBattery: true,
        perModule: false,
        microinverter: false,
        exportLimit: false,
      },
      pvKw: 3.2,
      loadKw: 4.0,
      batteryKw: -0.8,
      gridKw: 0,
      soc: 83,
      gridAvailable: false,
    });
    expect(deriveScenario(s, NOW)).toBe("queda");
    expect(buildScenarioCopy("queda", s, { now: NOW }).tone).toBe("alert");
  });

  it("10. backup: gridAvailable === false and pv <= 0.05", () => {
    const s = makeSnapshot({
      capabilities: {
        hasMeter: true,
        hasBattery: true,
        perModule: false,
        microinverter: false,
        exportLimit: false,
      },
      pvKw: 0,
      loadKw: 1.1,
      batteryKw: -1.1,
      gridKw: 0,
      soc: 57,
      gridAvailable: false,
    });
    expect(deriveScenario(s, NOW)).toBe("backup");
    expect(buildScenarioCopy("backup", s, { now: NOW }).title).toBe("Backup ligado");
  });

  it("11. gridzero: exportLimited === true", () => {
    const s = makeSnapshot({ exportLimited: true, pvKw: 3.0, loadKw: 3.0, gridKw: 0 });
    expect(deriveScenario(s, NOW)).toBe("gridzero");
    expect(buildScenarioCopy("gridzero", s, { now: NOW }).tone).toBe("info");
  });

  it("12. offline: lastUpdate older than 30 minutes overrides everything", () => {
    const stale = new Date(NOW.getTime() - 31 * 60_000);
    const s = makeSnapshot({
      lastUpdate: stale,
      inverterFault: { code: "E1", text: "Erro" },
      gridAvailable: false,
    });
    expect(deriveScenario(s, NOW)).toBe("offline");
    expect(buildScenarioCopy("offline", s, { now: NOW }).title).toBe(
      "Dados desatualizados"
    );
  });

  it("13. falha: inverterFault overrides grid outage", () => {
    const s = makeSnapshot({
      inverterFault: { code: "507", text: "Falha de isolamento CC" },
      gridAvailable: false,
    });
    expect(deriveScenario(s, NOW)).toBe("falha");
    expect(buildScenarioCopy("falha", s, { now: NOW }).tone).toBe("alert");
  });

  it("no meter: defaults to excedente when pv > 0.05 and never invents load/grid", () => {
    const s = makeSnapshot({
      capabilities: {
        hasMeter: false,
        hasBattery: false,
        perModule: false,
        microinverter: false,
        exportLimit: false,
      },
      pvKw: 4.5,
      loadKw: null,
      gridKw: null,
    });
    expect(deriveScenario(s, NOW)).toBe("excedente");
    const scene = buildSceneProps(s, "sol", "dia", NOW);
    expect(scene.loadKw).toBeNull();
    expect(scene.gridKw).toBeNull();
    expect(deriveGridColumnMeta(s).valueText).toBe("—");
  });
});

describe("Clareza 3D domain — formatting, flow speed, weather & suncalc", () => {
  it("formats PT-BR numbers, power, energy, and currency cleanly", () => {
    expect(formatPtBrNumber(6.8, 1)).toBe("6,8");
    expect(formatKwPtBr(6.8)).toBe("6,8 kW");
    expect(formatKwPtBr(null)).toBe("—");
    expect(formatKwhPtBr(4512, 0)).toBe("4.512 kWh");
    expect(formatCurrencyPtBr(21480, 0)).toBe("R$ 21.480");
  });

  it("computes flow duration clamped to [0.45, 2.3]", () => {
    expect(computeFlowDurationSec(6.8, 7.2)).toBeCloseTo(0.67, 2);
    expect(computeFlowDurationSec(10, 7.2)).toBe(0.45);
    expect(computeFlowDurationSec(0, 7.2)).toBe(2.3);
  });

  it("maps WMO codes and weather fallbacks", () => {
    expect(mapWmoToWeather(0)).toBe("sol");
    expect(mapWmoToWeather(2)).toBe("parcial");
    expect(mapWmoToWeather(3)).toBe("nublado");
    expect(mapWmoToWeather(45)).toBe("neblina");
    expect(mapWmoToWeather(63)).toBe("chuva");
    expect(mapWmoToWeather(95)).toBe("tempestade");
    expect(mapWmoToWeather(73)).toBe("nublado");
    expect(fallbackWeather("dia")).toBe("parcial");
    expect(fallbackWeather("noite")).toBe("sol");
  });

  it("computes SunCalc day/night/twilight windows for Videira-SC", () => {
    const midday = new Date("2026-12-14T15:00:00Z"); // 12:00 BRT
    const midnight = new Date("2026-12-14T03:00:00Z"); // 00:00 BRT
    expect(deriveTimeOfDay(-27.008, -51.152, midday)).toBe("dia");
    expect(deriveTimeOfDay(-27.008, -51.152, midnight)).toBe("noite");
    expect(getSunriseLabel(-27.008, -51.152, midday)).toMatch(/^\d{2}:\d{2}$/);
  });

  it("normalizes Fronius and Fox ESS inverted grid/battery signs in adapter", () => {
    // Fronius flowdata: negative PowerGrid means exporting to grid
    expect(normalizeGridKwByProvider("fronius", -3500)).toBe(3.5);
    expect(normalizeGridKwByProvider("fronius", 1200)).toBe(-1.2);
    expect(normalizeBatteryKwByProvider("fronius", -2000)).toBe(2.0);
    // Fox ESS mapper stores import - export (positive = import) and discharge - charge (positive = discharge)
    expect(normalizeGridKwByProvider("foxess", 1200)).toBe(-1.2);
    expect(normalizeGridKwByProvider("foxess", -2300)).toBe(2.3);
    expect(normalizeBatteryKwByProvider("foxess", 55)).toBe(-0.055);
    expect(normalizeBatteryKwByProvider("foxess", -1500)).toBe(1.5);
    // Huawei keeps positive export / positive charge
    expect(normalizeGridKwByProvider("huawei", 2300)).toBe(2.3);
    expect(normalizeBatteryKwByProvider("huawei", 1500)).toBe(1.5);

    const snap = adaptApiPlantToSnapshot({
      id: "pl-1",
      name: "Usina Teste",
      city: "Videira",
      kwp: 10,
      has_battery: true,
      provider: "fronius",
      pv_w: 6000,
      load_w: 2000,
      grid_w: -4000,
      battery_w: 0,
      battery_soc: 80,
      grid_status: "on",
      work_mode: "normal",
      last_ts: NOW.toISOString(),
    });
    expect(deriveSystemKind(snap)).toBe("hibrido");
    expect(snap.gridKw).toBe(4);
    expect(snap.loadKw).toBe(2);
    expect(buildSceneAccessibilityLabel(snap, "sol")).toBe(
      "Casa: solar 6,0 kW, consumo 2,0 kW, ensolarado"
    );

    const microSnap = adaptApiPlantToSnapshot({
      id: "pl-2",
      name: "Galpão Industrial",
      city: "Caçador",
      kwp: 45,
      has_battery: false,
      property_type: "galpao",
      system_type: "micro",
      has_meter: false,
      provider: "fronius",
      pv_w: 18500,
      load_w: 1000,
      grid_w: -17500,
      last_ts: NOW.toISOString(),
    });
    expect(microSnap.property).toBe("galpao");
    expect(deriveSystemKind(microSnap)).toBe("micro");
    expect(microSnap.capabilities.hasMeter).toBe(false);
    expect(microSnap.loadKw).toBeNull();
  });
});
