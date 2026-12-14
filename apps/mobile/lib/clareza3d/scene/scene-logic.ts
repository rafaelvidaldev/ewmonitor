import { computeFlowDurationSec, formatPtBrNumber } from "../domain/scenario";
import type { PropertyKind, Scenario, SceneProps, TimeOfDay, WeatherKind } from "../domain/types";
import { STATIC_SCENE_SVG_TEMPLATE } from "./static-svg-template";

export interface ScenePalette {
  skyStops: [string, string, ...string[]];
  slabTop: string;
  slabL: string;
  slabR: string;
  wallL: string;
  wallR: string;
  roof: string;
  roofBack: string;
  roofEdge: string;
  panel: string;
  panelLine: string;
  win: string;
  frame: string;
  door: string;
  trunk: string;
  leaf: string;
  leafD: string;
  path: string;
  equip: string;
  equipD: string;
  pole: string;
  wire: string;
  wireOp: string;
  lampHead: string;
  shadowOp: string;
  glare: string;
  chip: string;
  chipLine: string;
  chipTxt: string;
  chipSub: string;
  socOn0: string;
  socOn1: string;
  socOn2: string;
  socOn3: string;
  led: string;
}

export interface ComputedSceneModel {
  c: ScenePalette;
  d: Record<string, "inline" | "none">;
  sunPos: { xPct: number; yPct: number; core: string };
  clouds: Array<{ xPct: number; yPct: number; wPct: number }>;
  cloudCol: string;
  chips: {
    pv: { show: boolean; label: string; value: string; dotColor: string };
    load: { show: boolean; label: string; value: string; dotColor: string };
    grid: { show: boolean; label: string; value: string; dotColor: string };
    bat: { show: boolean; label: string; value: string; dotColor: string };
  };
  flows: {
    pv: { active: boolean; durationSec: number };
    load: { active: boolean; durationSec: number };
    exp: { active: boolean; durationSec: number };
    imp: { active: boolean; durationSec: number };
    batC: { active: boolean; durationSec: number };
    batD: { active: boolean; durationSec: number };
  };
  showRain: boolean;
  showFlash: boolean;
  showFog: boolean;
  showSun: boolean;
  showMoon: boolean;
  showStars: boolean;
  showOffline: boolean;
  showFault: boolean;
  showWeakModule: boolean;
}

/**
 * Example scenario values from `docs/visual-clareza-3d/referencia/cena/cena-logica.js`
 * used strictly by the DEV Scene Gallery (never for real plant screens).
 */
export const EXAMPLE_SCENARIOS: Record<
  Scenario,
  { pv: number; load: number; bat: number; soc: number; gridOff?: boolean; fault?: boolean; offline?: boolean; limited?: boolean }
> = {
  excedente: { pv: 6.8, load: 2.1, bat: 0, soc: 88 },
  insuficiente: { pv: 2.4, load: 4.6, bat: 0, soc: 64 },
  autoconsumo: { pv: 3.1, load: 3.1, bat: 0, soc: 90 },
  noite: { pv: 0, load: 1.2, bat: 0, soc: 40 },
  carregando: { pv: 6.2, load: 1.8, bat: 4.4, soc: 62 },
  cheia: { pv: 6.5, load: 1.9, bat: 0, soc: 100 },
  descarga: { pv: 0, load: 2.3, bat: -2.3, soc: 71 },
  elevado: { pv: 4.0, load: 9.5, bat: -3.0, soc: 48 },
  queda: { pv: 3.2, load: 4.0, bat: -0.8, soc: 83, gridOff: true },
  backup: { pv: 0, load: 1.1, bat: -1.1, soc: 57, gridOff: true },
  gridzero: { pv: 3.0, load: 3.0, bat: 0, soc: 90, limited: true },
  offline: { pv: 0, load: 0, bat: 0, soc: 0, offline: true },
  falha: { pv: 0, load: 2.6, bat: 0, soc: 50, fault: true },
};

const DAY_BASE = {
  skyStops: ["#4FA8F0", "#A9D8FF", "#E6F3FF"] as [string, string, string],
  slabTop: "#DCE7CF",
  slabL: "#B9C7AC",
  slabR: "#A5B497",
  wallL: "#EEF2F8",
  wallR: "#FFFFFF",
  roof: "#2B3452",
  roofBack: "#3A4466",
  roofEdge: "#1B2238",
  panel: "#13297A",
  panelLine: "#3B5BD6",
  win: "#A8CFF5",
  frame: "#C9D0DE",
  door: "#0B1E6D",
  trunk: "#8A6A4F",
  leaf: "#86B86F",
  leafD: "#5E9150",
  path: "#F1F4FA",
  equip: "#F7F8FB",
  equipD: "#D6DCE8",
  pole: "#7A8296",
  wire: "#4A5268",
  wireOp: "0.8",
  lampHead: "#C9D0DE",
  shadowOp: "0.16",
  glare: "0.55",
};

const NIGHT_BASE = {
  skyStops: ["#040A22", "#0B1847", "#1A2A6C"] as [string, string, string],
  slabTop: "#26354C",
  slabL: "#1A2638",
  slabR: "#152030",
  wallL: "#3D4A6E",
  wallR: "#4F5C82",
  roof: "#121729",
  roofBack: "#1A2036",
  roofEdge: "#0A0E1C",
  panel: "#0A1438",
  panelLine: "#25397F",
  win: "#FFC94D",
  frame: "#2A3554",
  door: "#0A1230",
  trunk: "#3F3530",
  leaf: "#33503F",
  leafD: "#243C30",
  path: "#3A4766",
  equip: "#7581A5",
  equipD: "#4E5A7E",
  pole: "#5A6380",
  wire: "#8A93B0",
  wireOp: "0.7",
  lampHead: "#FFE7A3",
  shadowOp: "0",
  glare: "0.07",
};

const CLOUD_LAYOUTS: Record<
  WeatherKind,
  Array<[number, number, number]> | undefined
> = {
  sol: undefined,
  parcial: [
    [4, 9, 40],
    [54, 21, 30],
  ],
  nublado: [
    [-8, 3, 50],
    [30, -2, 54],
    [66, 8, 44],
    [8, 20, 40],
  ],
  chuva: [
    [-8, 1, 52],
    [28, -3, 56],
    [64, 5, 46],
    [6, 17, 42],
    [52, 20, 40],
  ],
  tempestade: [
    [-8, 1, 52],
    [28, -3, 56],
    [64, 5, 46],
    [6, 17, 42],
    [52, 20, 40],
  ],
  neblina: undefined,
};

function fmtKwShort(v: number): string {
  const abs = Math.round(Math.abs(v) * 10) / 10;
  return `${formatPtBrNumber(abs, 1)} kW`;
}

function propLabel(prop: PropertyKind): string {
  if (prop === "solo") return "Sítio";
  if (prop === "galpao") return "Empresa";
  return "Casa";
}

export function computeSceneModel(props: SceneProps): ComputedSceneModel {
  const { property, system, weather, time, pvKw, loadKw, gridKw, batteryKw, soc, flags, plantKwp } =
    props;
  const showChips = props.showChips !== false;
  const hyb = system === "hibrido";
  const meter = loadKw !== null || gridKw !== null;
  const off = flags.offline;
  const night = time === "noite";
  const rainy = weather === "chuva" || weather === "tempestade";
  const clearish = weather === "sol" || weather === "parcial";

  let base: typeof DAY_BASE;
  if (night) {
    base = {
      ...NIGHT_BASE,
      ...(rainy || weather === "neblina"
        ? {
            skyStops: ["#070D1E", "#172036", "#26304A"] as [
              string,
              string,
              string,
            ],
            slabTop: "#2B394C",
          }
        : {}),
    };
  } else if (weather === "tempestade") {
    base = {
      ...DAY_BASE,
      skyStops: ["#242C3C", "#4A5468", "#6D778A"],
      slabTop: "#7F8F7E",
      slabL: "#65735F",
      slabR: "#566351",
      wallL: "#A9B1BF",
      wallR: "#BCC3CF",
      roof: "#1E2438",
      roofBack: "#2A314A",
      panel: "#101C4A",
      panelLine: "#3B4F9A",
      win: "#FFD36B",
      leaf: "#4F7A47",
      leafD: "#3D6338",
      path: "#9AA3B8",
      equip: "#D3D8E2",
      equipD: "#A9B1C2",
      shadowOp: "0",
      glare: "0.14",
      lampHead: "#FFE7A3",
    };
  } else if (weather === "chuva") {
    base = {
      ...DAY_BASE,
      skyStops: ["#5A677C", "#8F9BAD", "#B5BFCC"],
      slabTop: "#A3B39C",
      slabL: "#82927D",
      slabR: "#717F6C",
      wallL: "#CDD3DD",
      wallR: "#DCE1E8",
      roof: "#252C44",
      roofBack: "#323A57",
      panel: "#14235C",
      panelLine: "#5068C0",
      win: "#8FB3D9",
      leaf: "#679A5C",
      leafD: "#4A7744",
      path: "#C2CAD8",
      shadowOp: "0",
      glare: "0.24",
    };
  } else if (weather === "neblina") {
    base = {
      ...DAY_BASE,
      skyStops: ["#B9C1CC", "#D9DEE4", "#EEF0F3"],
      slabTop: "#D0D8CB",
      slabL: "#B4BEAD",
      slabR: "#A3AE9C",
      wallL: "#E6E9EE",
      panel: "#2A3A75",
      panelLine: "#52639F",
      win: "#C7D6E6",
      shadowOp: "0",
      glare: "0",
    };
  } else if (weather === "nublado") {
    base = {
      ...DAY_BASE,
      skyStops: ["#8995A8", "#BBC4D0", "#DCE1E8"],
      slabTop: "#CBD5C4",
      slabL: "#AAB5A2",
      slabR: "#98A390",
      wallL: "#E3E7EE",
      wallR: "#F2F4F7",
      panel: "#1A2A66",
      panelLine: "#3A4E9E",
      shadowOp: "0",
      glare: "0.05",
    };
  } else if (time === "amanhecer") {
    base = {
      ...DAY_BASE,
      skyStops: ["#2F4C92", "#9C86B4", "#FFB98A", "#FFE2B4"] as unknown as [
        string,
        string,
        string,
      ],
      slabTop: "#D8D7BF",
      slabL: "#B3B19B",
      slabR: "#9F9D89",
      wallL: "#E0DAE6",
      wallR: "#FFE8D2",
      panelLine: "#6A7BE0",
      win: "#FFD38A",
      shadowOp: "0.2",
      glare: "0.5",
    };
  } else if (time === "por") {
    base = {
      ...DAY_BASE,
      skyStops: ["#2E2B74", "#A95A8E", "#FF8A5B", "#FFC983"] as unknown as [
        string,
        string,
        string,
      ],
      slabTop: "#D9CCAF",
      slabL: "#B5A98F",
      slabR: "#A0957D",
      wallL: "#D9C4CF",
      wallR: "#FFD7B5",
      panelLine: "#7A6BE0",
      win: "#FFC94D",
      shadowOp: "0.22",
      glare: "0.55",
      lampHead: "#FFE7A3",
    };
  } else if (weather === "parcial") {
    base = {
      ...DAY_BASE,
      skyStops: ["#6AA6DA", "#B5D3EC", "#E4EEF7"],
      shadowOp: "0.08",
      glare: "0.16",
    };
  } else {
    base = { ...DAY_BASE };
  }

  if (off) {
    base = { ...base, shadowOp: "0", glare: "0" };
  }

  const darkChip = night || weather === "tempestade";
  const socVal = soc ?? 0;
  const c: ScenePalette = {
    ...base,
    chip: darkChip ? "rgba(9,20,70,0.9)" : "rgba(255,255,255,0.95)",
    chipLine: darkChip ? "rgba(255,255,255,0.16)" : "#C9D0DE",
    chipTxt: darkChip ? "#FFFFFF" : "#0B1E6D",
    chipSub: darkChip ? "#B9C4E8" : "#535A6B",
    socOn0: socVal > 0 ? "#19B37A" : base.equipD,
    socOn1: socVal > 25 ? "#19B37A" : base.equipD,
    socOn2: socVal > 50 ? "#19B37A" : base.equipD,
    socOn3: socVal > 75 ? "#19B37A" : base.equipD,
    led: flags.fault ? "#E5484D" : off ? "#9AA3B8" : "#19B37A",
  };

  const batVal = batteryKw ?? 0;
  const gridVal = gridKw ?? 0;
  const loadVal = loadKw ?? 0;

  const pvActive = pvKw > 0.05 && !off;
  const loadActive = meter && loadVal > 0.05 && !off;
  const expActive = meter && !flags.gridOff && gridVal > 0.05 && !off;
  const impActive = meter && !flags.gridOff && gridVal < -0.05 && !off;
  const batCActive = hyb && batVal > 0.05 && !off;
  const batDActive = hyb && batVal < -0.05 && !off;

  const d: Record<string, "inline" | "none"> = {
    casa: property === "casa" ? "inline" : "none",
    solo: property === "solo" ? "inline" : "none",
    galpao: property === "galpao" ? "inline" : "none",
    bat: hyb ? "inline" : "none",
    inv: system !== "micro" ? "inline" : "none",
    gw: system === "micro" ? "inline" : "none",
    gridOff: flags.gridOff ? "inline" : "none",
    wet: rainy ? "inline" : "none",
    lamp: night || time === "por" || weather === "tempestade" ? "inline" : "none",
  };

  const sunPos =
    time === "amanhecer"
      ? { xPct: 4, yPct: 22, core: "#FFD08A" }
      : time === "por"
        ? { xPct: 76, yPct: 20, core: "#FFC27A" }
        : { xPct: 72, yPct: 3, core: "#FFF6CC" };

  let cloudCol = "#FFFFFF";
  if (weather === "nublado") cloudCol = "#F1F3F7";
  if (weather === "chuva") cloudCol = "#7E899B";
  if (weather === "tempestade") cloudCol = "#3E475A";
  if (night) cloudCol = weather === "parcial" ? "#2B3657" : "#262F45";
  if (!night && weather === "parcial" && (time === "amanhecer" || time === "por")) {
    cloudCol = "#FFE1CC";
  }

  const clouds = (CLOUD_LAYOUTS[weather] ?? []).map(([xPct, yPct, wPct]) => ({
    xPct,
    yPct,
    wPct,
  }));

  const gridDotColor = flags.gridOff
    ? "#E5484D"
    : gridVal > 0.05
      ? "#19B37A"
      : gridVal < -0.05
        ? "#FF7A1A"
        : "#9AA3B8";

  const batPrefix = batVal > 0.05 ? "+" : batVal < -0.05 ? "−" : "";

  return {
    c,
    d,
    sunPos,
    clouds,
    cloudCol,
    chips: {
      pv: {
        show: showChips && !off,
        label: flags.limited
          ? "Solar · limitado"
          : pvKw < 0.05 && night
            ? "Solar · noite"
            : "Solar",
        value: fmtKwShort(pvKw),
        dotColor: "#FFC400",
      },
      load: {
        show: showChips && meter && loadKw !== null && !off,
        label: propLabel(property),
        value: loadKw !== null ? fmtKwShort(loadKw) : "—",
        dotColor: "#4D8DFF",
      },
      grid: {
        show: showChips && meter && !off,
        label: flags.gridOff
          ? "Rede caiu"
          : gridVal > 0.05
            ? "Vai p/ rede"
            : gridVal < -0.05
              ? "Vem da rede"
              : "Rede",
        value: flags.gridOff ? "sem energia" : fmtKwShort(gridVal),
        dotColor: gridDotColor,
      },
      bat: {
        show: showChips && hyb && soc !== null && !off,
        label: `Bateria ${Math.round(socVal)}%`,
        value: `${batPrefix}${fmtKwShort(batVal)}`,
        dotColor: "#9B6BFF",
      },
    },
    flows: {
      pv: { active: pvActive, durationSec: computeFlowDurationSec(pvKw, plantKwp) },
      load: {
        active: loadActive,
        durationSec: computeFlowDurationSec(loadVal, plantKwp),
      },
      exp: {
        active: expActive,
        durationSec: computeFlowDurationSec(gridVal, plantKwp),
      },
      imp: {
        active: impActive,
        durationSec: computeFlowDurationSec(gridVal, plantKwp),
      },
      batC: {
        active: batCActive,
        durationSec: computeFlowDurationSec(batVal, plantKwp),
      },
      batD: {
        active: batDActive,
        durationSec: computeFlowDurationSec(batVal, plantKwp),
      },
    },
    showRain: rainy,
    showFlash: weather === "tempestade",
    showFog: weather === "neblina",
    showSun: !night && clearish,
    showMoon: night && weather !== "chuva" && weather !== "tempestade" && weather !== "neblina",
    showStars: night && clearish,
    showOffline: off,
    showFault: flags.fault && !off,
    showWeakModule: system === "micro" && flags.weakModuleIndex !== null && !off,
  };
}

/**
 * Strips any `<g ... display="none">...</g>` (properly balancing nested `<g>`)
 * and `<circle ... display="none"></circle>` elements because `react-native-svg`
 * does not honor `display="none"` reliably on all platforms (INSTRUCOES.md §7.8).
 */
export function stripHiddenDisplayNone(svg: string): string {
  let out = svg.replace(
    /<circle\b[^>]*\bdisplay="none"[^>]*>(?:<\/circle>)?/g,
    ""
  );

  // Iteratively remove outermost <g ... display="none">...</g> balancing nested <g>
  while (true) {
    const startIdx = out.search(/<g\b[^>]*\bdisplay="none"[^>]*>/);
    if (startIdx === -1) break;

    const firstTagClose = out.indexOf(">", startIdx);
    if (firstTagClose === -1) break;

    let depth = 1;
    let cursor = firstTagClose + 1;
    while (depth > 0 && cursor < out.length) {
      const nextOpen = out.indexOf("<g", cursor);
      const nextClose = out.indexOf("</g>", cursor);
      if (nextClose === -1) break;

      if (nextOpen !== -1 && nextOpen < nextClose) {
        // Ensure `<g` is followed by whitespace or `>` (not `<g...` word like `<gradient`)
        const after = out[nextOpen + 2];
        if (after === " " || after === ">") {
          depth += 1;
        }
        cursor = nextOpen + 2;
      } else {
        depth -= 1;
        cursor = nextClose + 4;
      }
    }

    out = out.slice(0, startIdx) + out.slice(cursor);
  }

  return out;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

/**
 * Shifts a `#RRGGBB` color lighter (`pct > 0`) or darker (`pct < 0`).
 * Used to synthesize highlight, midtone, and shadow stops from the active palette.
 */
export function shadeHex(hex: string, pct: number): string {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const factor = pct / 100;
  const nr = factor >= 0 ? r + (255 - r) * factor : r * (1 + factor);
  const ng = factor >= 0 ? g + (255 - g) * factor : g * (1 + factor);
  const nb = factor >= 0 ? b + (255 - b) * factor : b * (1 + factor);
  return (
    "#" +
    [clampByte(nr), clampByte(ng), clampByte(nb)]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

const GRADIENT_SLOTS: ReadonlyArray<[keyof ScenePalette, string]> = [
  ["slabTop", "gSlabTop"],
  ["slabL", "gSlabL"],
  ["slabR", "gSlabR"],
  ["wallL", "gWallL"],
  ["wallR", "gWallR"],
  ["roof", "gRoof"],
  ["roofBack", "gRoofBack"],
  ["panel", "gPanel"],
  ["win", "gWin"],
  ["door", "gDoor"],
  ["equip", "gEquip"],
  ["equipD", "gEquipD"],
  ["leaf", "gLeaf"],
  ["leafD", "gLeafD"],
  ["path", "gPath"],
];

function buildSceneDefs(model: ComputedSceneModel): string {
  const { c, d } = model;
  const isNight = d.lamp === "inline";
  const winStops = isNight
    ? `<stop offset="0%" stop-color="#FFF5C8"/><stop offset="55%" stop-color="${c.win}"/><stop offset="100%" stop-color="#D67C18"/>`
    : `<stop offset="0%" stop-color="${shadeHex(c.win, 24)}"/><stop offset="52%" stop-color="${c.win}"/><stop offset="100%" stop-color="${shadeHex(c.win, -18)}"/>`;

  return (
    "<defs>" +
    `<radialGradient id="gIslandShadow" cx="50%" cy="50%" r="50%">` +
    `<stop offset="0%" stop-color="#060B22" stop-opacity="0.85"/>` +
    `<stop offset="65%" stop-color="#0B1E6D" stop-opacity="0.35"/>` +
    `<stop offset="100%" stop-color="#0B1E6D" stop-opacity="0"/>` +
    `</radialGradient>` +
    `<linearGradient id="gCastShadow" x1="0%" y1="0%" x2="100%" y2="100%">` +
    `<stop offset="0%" stop-color="#0B1E6D" stop-opacity="1"/>` +
    `<stop offset="100%" stop-color="#0B1E6D" stop-opacity="0.35"/>` +
    `</linearGradient>` +
    `<linearGradient id="gGlare" x1="0%" y1="0%" x2="100%" y2="100%">` +
    `<stop offset="0%" stop-color="#FFFFFF" stop-opacity="0"/>` +
    `<stop offset="45%" stop-color="#FFFFFF" stop-opacity="0.62"/>` +
    `<stop offset="65%" stop-color="#FFFFFF" stop-opacity="0.22"/>` +
    `<stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>` +
    `</linearGradient>` +
    `<radialGradient id="gLampGlow" cx="50%" cy="50%" r="50%">` +
    `<stop offset="0%" stop-color="#FFEBA6" stop-opacity="0.95"/>` +
    `<stop offset="50%" stop-color="#FFC94D" stop-opacity="0.45"/>` +
    `<stop offset="100%" stop-color="#FFC94D" stop-opacity="0"/>` +
    `</radialGradient>` +
    `<linearGradient id="gSlabTop" x1="0%" y1="0%" x2="100%" y2="100%">` +
    `<stop offset="0%" stop-color="${shadeHex(c.slabTop, 9)}"/>` +
    `<stop offset="55%" stop-color="${c.slabTop}"/>` +
    `<stop offset="100%" stop-color="${shadeHex(c.slabTop, -12)}"/>` +
    `</linearGradient>` +
    `<linearGradient id="gSlabL" x1="0%" y1="0%" x2="0%" y2="100%">` +
    `<stop offset="0%" stop-color="${shadeHex(c.slabL, 6)}"/>` +
    `<stop offset="100%" stop-color="${shadeHex(c.slabL, -16)}"/>` +
    `</linearGradient>` +
    `<linearGradient id="gSlabR" x1="0%" y1="0%" x2="0%" y2="100%">` +
    `<stop offset="0%" stop-color="${shadeHex(c.slabR, 4)}"/>` +
    `<stop offset="100%" stop-color="${shadeHex(c.slabR, -18)}"/>` +
    `</linearGradient>` +
    `<linearGradient id="gWallL" x1="0%" y1="0%" x2="0%" y2="100%">` +
    `<stop offset="0%" stop-color="${shadeHex(c.wallL, -10)}"/>` +
    `<stop offset="45%" stop-color="${shadeHex(c.wallL, 4)}"/>` +
    `<stop offset="100%" stop-color="${shadeHex(c.wallL, -7)}"/>` +
    `</linearGradient>` +
    `<linearGradient id="gWallR" x1="0%" y1="0%" x2="0%" y2="100%">` +
    `<stop offset="0%" stop-color="${shadeHex(c.wallR, -8)}"/>` +
    `<stop offset="40%" stop-color="${c.wallR}"/>` +
    `<stop offset="100%" stop-color="${shadeHex(c.wallR, -8)}"/>` +
    `</linearGradient>` +
    `<linearGradient id="gRoof" x1="0%" y1="0%" x2="100%" y2="100%">` +
    `<stop offset="0%" stop-color="${shadeHex(c.roof, 15)}"/>` +
    `<stop offset="55%" stop-color="${c.roof}"/>` +
    `<stop offset="100%" stop-color="${shadeHex(c.roof, -16)}"/>` +
    `</linearGradient>` +
    `<linearGradient id="gRoofBack" x1="0%" y1="0%" x2="100%" y2="100%">` +
    `<stop offset="0%" stop-color="${shadeHex(c.roofBack, 12)}"/>` +
    `<stop offset="100%" stop-color="${shadeHex(c.roofBack, -14)}"/>` +
    `</linearGradient>` +
    `<linearGradient id="gPanel" x1="0%" y1="0%" x2="100%" y2="100%">` +
    `<stop offset="0%" stop-color="${shadeHex(c.panel, -12)}"/>` +
    `<stop offset="42%" stop-color="${c.panel}"/>` +
    `<stop offset="68%" stop-color="${shadeHex(c.panel, 20)}"/>` +
    `<stop offset="100%" stop-color="${shadeHex(c.panel, -12)}"/>` +
    `</linearGradient>` +
    `<linearGradient id="gWin" x1="0%" y1="0%" x2="100%" y2="100%">${winStops}</linearGradient>` +
    `<linearGradient id="gDoor" x1="0%" y1="0%" x2="0%" y2="100%">` +
    `<stop offset="0%" stop-color="${shadeHex(c.door, 14)}"/>` +
    `<stop offset="100%" stop-color="${shadeHex(c.door, -18)}"/>` +
    `</linearGradient>` +
    `<linearGradient id="gEquip" x1="0%" y1="0%" x2="0%" y2="100%">` +
    `<stop offset="0%" stop-color="${shadeHex(c.equip, 6)}"/>` +
    `<stop offset="100%" stop-color="${shadeHex(c.equip, -11)}"/>` +
    `</linearGradient>` +
    `<linearGradient id="gEquipD" x1="0%" y1="0%" x2="0%" y2="100%">` +
    `<stop offset="0%" stop-color="${shadeHex(c.equipD, 8)}"/>` +
    `<stop offset="100%" stop-color="${shadeHex(c.equipD, -14)}"/>` +
    `</linearGradient>` +
    `<radialGradient id="gLeaf" cx="34%" cy="28%" r="72%">` +
    `<stop offset="0%" stop-color="${shadeHex(c.leaf, 20)}"/>` +
    `<stop offset="62%" stop-color="${c.leaf}"/>` +
    `<stop offset="100%" stop-color="${shadeHex(c.leaf, -16)}"/>` +
    `</radialGradient>` +
    `<radialGradient id="gLeafD" cx="34%" cy="28%" r="72%">` +
    `<stop offset="0%" stop-color="${shadeHex(c.leafD, 14)}"/>` +
    `<stop offset="100%" stop-color="${shadeHex(c.leafD, -18)}"/>` +
    `</radialGradient>` +
    `<linearGradient id="gPath" x1="0%" y1="0%" x2="100%" y2="100%">` +
    `<stop offset="0%" stop-color="${shadeHex(c.path, 5)}"/>` +
    `<stop offset="100%" stop-color="${shadeHex(c.path, -10)}"/>` +
    `</linearGradient>` +
    "</defs>"
  );
}

/**
 * Substitutes all palette & visibility tokens in `cena-estatica.svg.txt`,
 * injects dynamic PBR-style gradient `<defs>`, and strips hidden SVG subtrees.
 */
export function renderStaticSceneSvg(model: ComputedSceneModel): string {
  let xml = STATIC_SCENE_SVG_TEMPLATE;

  // Map `fill="{{c.<slot>}}"` attributes to synthesized gradients first,
  // preserving crisp solid colors on `stroke="..."` and small indicator elements.
  for (const [slot, gradId] of GRADIENT_SLOTS) {
    xml = xml.replaceAll(`fill="{{c.${slot}}}"`, `fill="url(#${gradId})"`);
  }

  xml = xml.replace(/\{\{c\.([a-zA-Z0-9_]+)\}\}/g, (_m, key: string) => {
    const val = (model.c as unknown as Record<string, string>)[key];
    return typeof val === "string" ? val : "#000000";
  });
  xml = xml.replace(/\{\{d\.([a-zA-Z0-9_]+)\}\}/g, (_m, key: string) => {
    return model.d[key] ?? "none";
  });

  // Soften island drop shadow, cast building shadows, solar glass glare, and night lamp glow
  xml = xml
    .replace(
      '<ellipse cx="195.0" cy="236.0" rx="170" ry="40" fill="#0B1E6D" opacity="0.13"></ellipse>',
      '<ellipse cx="195.0" cy="236.0" rx="174" ry="43" fill="url(#gIslandShadow)" opacity="0.34"></ellipse>'
    )
    .replaceAll(
      `fill="#0B1E6D" opacity="${model.c.shadowOp}"`,
      `fill="url(#gCastShadow)" opacity="${model.c.shadowOp}"`
    )
    .replaceAll(
      `fill="#FFFFFF" opacity="${model.c.glare}"`,
      `fill="url(#gGlare)" opacity="${model.c.glare}"`
    )
    .replaceAll(
      'fill="#FFC94D" opacity="0.22"',
      'fill="url(#gLampGlow)" opacity="0.55"'
    );

  // Inject <defs> immediately after the opening <svg ...> tag
  const defs = buildSceneDefs(model);
  xml = xml.replace(/(<svg\b[^>]*>)/, `$1${defs}`);

  return stripHiddenDisplayNone(xml);
}
