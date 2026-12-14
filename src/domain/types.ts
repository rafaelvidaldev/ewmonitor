export type ProviderKind = "huawei" | "foxess" | "fronius" | "hoymiles" | "intelbras";

export type GridStatus = "on" | "off" | "unknown";

export type WorkMode = "normal" | "backup" | "offline" | "fault" | "unknown";

export type PlantKind = "on_grid" | "hybrid";

export type DeviceKind = "inverter" | "battery" | "meter" | "other";

export type AlertType =
  | "grid_outage"
  | "low_battery_backup"
  | "no_communication"
  | "inverter_fault"
  | "zero_generation"
  | "regional_outage"
  | "string_loss"
  | "string_deviation";

export type AlertSeverity = "info" | "media" | "alta";

export type AlertStatus = "aberto" | "reconhecido" | "resolvido";

export type NotifyAudience = "customer_and_team" | "team_only";

export interface PlantRef {
  providerPlantId: string;
  name: string;
  kwp?: number | null;
  kind?: PlantKind;
  hasBattery?: boolean;
  city?: string | null;
  lat?: number | null;
  lng?: number | null;
  timezone?: string;
  raw?: unknown;
}

export interface PlantContext {
  id: string;
  tenantId: string;
  name: string;
  kind: PlantKind;
  hasBattery: boolean;
  city: string | null;
  timezone: string;
}

export interface NormalizedReading {
  providerPlantId: string;
  ts: Date;
  pvW: number | null;
  loadW: number | null;
  gridW: number | null;
  batteryW: number | null;
  batterySoc: number | null;
  gridVoltageV: number | null;
  gridStatus: GridStatus;
  workMode: WorkMode;
  raw: unknown;
}

export interface MpptReading {
  index: number;
  voltageV: number | null;
  currentA: number | null;
  powerW: number | null;
}

export interface NormalizedInverterReading {
  providerPlantId: string;
  providerDeviceId: string;
  ts: Date;
  acPowerW: number | null;
  dcPowerW: number | null;
  temperatureC: number | null;
  efficiencyPct: number | null;
  gridVoltageV: number | null;
  mppts: MpptReading[];
  raw: unknown;
}

export interface NormalizedDailyEnergy {
  providerPlantId: string;
  day: string; // YYYY-MM-DD
  generatedKwh: number | null;
  consumedKwh: number | null;
  exportedKwh: number | null;
  importedKwh: number | null;
  raw?: unknown;
}

export interface OpenAlert {
  id?: string;
  type: AlertType;
  severity: AlertSeverity;
  status: "aberto" | "reconhecido";
  openedAt: Date;
  city?: string | null;
  data?: Record<string, unknown>;
}

export interface AlertOpenAction {
  kind: "open";
  type: AlertType;
  severity: AlertSeverity;
  plantId?: string;
  city?: string;
  notifyAudience: NotifyAudience;
  data: Record<string, unknown>;
}

export interface AlertResolveAction {
  kind: "resolve";
  type: AlertType;
  alertId?: string;
  plantId?: string;
  city?: string;
  notifyRecovery: boolean;
  notifyAudience: NotifyAudience;
  data: Record<string, unknown>;
}

export type AlertAction = AlertOpenAction | AlertResolveAction;

export interface AlertEvaluationResult {
  toOpen: AlertOpenAction[];
  toResolve: AlertResolveAction[];
}
