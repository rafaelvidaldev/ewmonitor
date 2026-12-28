export type PropertyKind = "casa" | "solo" | "galpao";
export type SystemKind = "ongrid" | "micro" | "hibrido";
export type WeatherKind =
  | "sol"
  | "parcial"
  | "nublado"
  | "chuva"
  | "tempestade"
  | "neblina";
export type TimeOfDay = "dia" | "amanhecer" | "por" | "noite";

export type Scenario =
  | "excedente"
  | "insuficiente"
  | "autoconsumo"
  | "noite"
  | "carregando"
  | "cheia"
  | "descarga"
  | "elevado"
  | "queda"
  | "backup"
  | "gridzero"
  | "offline"
  | "falha";

export type StatusTone = "ok" | "info" | "warn" | "alert";

export interface PlantCapabilities {
  hasMeter: boolean;
  hasBattery: boolean;
  perModule: boolean;
  microinverter: boolean;
  exportLimit: boolean;
}

export interface PlantSnapshot {
  plantId: string;
  name: string;
  city: string;
  kwp: number;
  property: PropertyKind;
  capabilities: PlantCapabilities;
  pvKw: number;
  loadKw: number | null; // null sem medidor
  gridKw: number | null; // + vai para a rede, - vem da rede; null sem medidor
  batteryKw: number | null; // + carregando, - descarregando
  soc: number | null; // 0-100
  batteryCapacityKwh?: number | null;
  gridAvailable: boolean | null;
  inverterFault: { code: string; text: string } | null;
  exportLimited: boolean;
  exportMode?: "unrestricted" | "zero_export" | "limited" | null;
  lastUpdate: Date;
  communicationOffline?: boolean;
  lat: number;
  lon: number;
  modules?: Array<{ index: number; watts: number }>;
}

export interface SceneProps {
  property: PropertyKind;
  system: SystemKind;
  weather: WeatherKind;
  time: TimeOfDay;
  pvKw: number;
  loadKw: number | null;
  gridKw: number | null;
  batteryKw: number | null;
  soc: number | null;
  flags: {
    gridOff: boolean;
    fault: boolean;
    offline: boolean;
    limited: boolean;
    weakModuleIndex: number | null;
  };
  plantKwp: number;
  showChips?: boolean;
}

export interface ScenarioCopy {
  scenario: Scenario;
  tone: StatusTone;
  title: string;
  subtitle: string;
  nowSentence: string;
}

export interface GridColumnMeta {
  label: string;
  valueText: string;
  color: string;
}
