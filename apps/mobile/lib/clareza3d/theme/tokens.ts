/**
 * Exact design tokens from `docs/visual-clareza-3d/referencia/tokens.json`.
 * Never substitute approximations — use these constants directly.
 */
export const FONTS = {
  regular: "PlusJakartaSans_400Regular",
  medium: "PlusJakartaSans_500Medium",
  semibold: "PlusJakartaSans_600SemiBold",
  bold: "PlusJakartaSans_700Bold",
  extrabold: "PlusJakartaSans_800ExtraBold",
} as const;

export interface ThemePalette {
  bg: string;
  card: string;
  line: string;
  text: string;
  sub: string;
  num: string;
  soft: string;
  tab: string;
  tabOn: string;
  tabOff: string;
  btn: string;
  btnLine: string;
  accentBg: string;
  accentTx: string;
  bar: string;
  barOn: string;
  grid: string;
  axis: string;
  gen: string;
  genFill: string;
  cons: string;
  link: string;
}

export const LIGHT_PALETTE: ThemePalette = {
  bg: "#F1F4FA",
  card: "#FFFFFF",
  line: "#DCE2EC",
  text: "#15171C",
  sub: "#535A6B",
  num: "#0B1E6D",
  soft: "#F1F4FA",
  tab: "#FFFFFF",
  tabOn: "#0B1E6D",
  tabOff: "#6B7387",
  btn: "#FFFFFF",
  btnLine: "#DCE2EC",
  accentBg: "#FFF3C4",
  accentTx: "#15171C",
  bar: "#DCE3F2",
  barOn: "#0B1E6D",
  grid: "#E4E8F0",
  axis: "#6B7387",
  gen: "#FFC400",
  genFill: "rgba(255,196,0,0.22)",
  cons: "#2F6BEA",
  link: "#0B1E6D",
};

export const DARK_PALETTE: ThemePalette = {
  bg: "#060B22",
  card: "#0D1638",
  line: "#1E2A58",
  text: "#F1F4FA",
  sub: "#A7B0CB",
  num: "#FFFFFF",
  soft: "#131E4A",
  tab: "#0A1230",
  tabOn: "#FFC400",
  tabOff: "#8C96B5",
  btn: "#111B44",
  btnLine: "#22306A",
  accentBg: "rgba(255,196,0,0.16)",
  accentTx: "#FFD54D",
  bar: "#1F2B5E",
  barOn: "#FFC400",
  grid: "#1A2550",
  axis: "#8C96B5",
  gen: "#FFC400",
  genFill: "rgba(255,196,0,0.18)",
  cons: "#6FA0FF",
  link: "#FFD54D",
};

export interface StatusColors {
  fundo: string;
  texto: string;
  icone: string;
}

export const STATUS_COLORS: {
  light: Record<"ok" | "warn" | "alert" | "info", StatusColors>;
  dark: Record<"ok" | "warn" | "alert" | "info", StatusColors>;
} = {
  light: {
    ok: { fundo: "#E3F6EE", texto: "#0B6B47", icone: "#19B37A" },
    warn: { fundo: "#FFF0E2", texto: "#8A3A00", icone: "#FF7A1A" },
    alert: { fundo: "#FDECEC", texto: "#A3161B", icone: "#E5484D" },
    info: { fundo: "#EAF0FF", texto: "#0B1E6D", icone: "#2F6BEA" },
  },
  dark: {
    ok: { fundo: "rgba(25,179,122,0.16)", texto: "#5FDDAE", icone: "#19B37A" },
    warn: { fundo: "rgba(255,122,26,0.16)", texto: "#FFB27A", icone: "#FF7A1A" },
    alert: { fundo: "rgba(229,72,77,0.18)", texto: "#FF9A9D", icone: "#E5484D" },
    info: { fundo: "rgba(77,141,255,0.16)", texto: "#A9C4FF", icone: "#4D8DFF" },
  },
};

export const FLOW_COLORS = {
  geracao: "#FFC400",
  consumo: "#4D8DFF",
  vai_para_rede: "#19B37A",
  vem_da_rede: "#FF7A1A",
  bateria: "#9B6BFF",
  sem_rede_ou_falha: "#E5484D",
  parado: "#9AA3B8",
} as const;

export const RADII = {
  cartao: 20,
  cena: 28,
  cartao_destaque: 24,
  chip_pill: 999,
  botao_icone: 22,
  bloco_interno: 14,
  selo_cena: 12,
} as const;

export const SPACING = {
  margem_lateral_cartoes: 12,
  gap_entre_blocos: 12,
  gap_grade_kpi: 10,
  padding_cartao: 16,
  padding_kpi: 14,
} as const;
