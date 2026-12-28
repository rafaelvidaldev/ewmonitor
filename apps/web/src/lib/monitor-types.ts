import type { TelemetryMetadata } from "./telemetry";
export type TabId =
  | "usinas"
  | "alertas"
  | "saude"
  | "integracoes"
  | "clientes"
  | "parametros";

export type SortKey = "priority" | "pv" | "today" | "name";

export interface ProviderAccount {
  id: string;
  tenant_id: string;
  provider: string;
  label: string;
  base_url: string | null;
  has_credentials: boolean;
  status: "ok" | "erro" | "limite";
  last_ok_at: string | null;
  last_error: string | null;
  plant_count?: number;
}

export interface IntegrationLog {
  id: string;
  ts: string;
  endpoint: string;
  ok: boolean;
  http_status: number | null;
  message: string | null;
  account_label: string;
  provider: string;
}

export interface PlantRow {
  id: string;
  tenant_id?: string;
  telemetry?: TelemetryMetadata | null;
  name: string;
  kwp: string | null;
  kind: "on_grid" | "hybrid";
  has_battery: boolean;
  city: string | null;
  provider: string | null;
  last_ts: string | null;
  pv_w: string | null;
  load_w: string | null;
  grid_w: string | null;
  battery_w: string | null;
  battery_soc: string | null;
  grid_voltage_v: string | null;
  grid_status: string | null;
  work_mode: string | null;
  today_kwh: string | null;
  month_kwh?: string | null;
  total_kwh?: string | null;
  device_count?: number;
  open_alert_count?: number;
  has_critical_alert?: boolean;
  property_type?: "casa" | "solo" | "galpao";
  system_type?: "on_grid" | "hybrid" | "micro";
  has_meter?: boolean | null;
}

export interface AlertRow {
  id: string;
  plant_id: string | null;
  plant_name?: string | null;
  plant_city?: string | null;
  type: string;
  severity: "info" | "media" | "alta";
  status: "aberto" | "reconhecido" | "resolvido";
  opened_at: string;
  resolved_at: string | null;
  data: Record<string, unknown>;
}

export interface HealthSummary {
  lastCollectionAt?: string | null;
  providerHealth?: Array<{
    provider: string; active_plants: number;
    recent_measured: number; recent_received: number; recent_unknown: number;
    missing: number; stale: number; accounts_with_errors: number;
    last_attempt_at: string | null; last_success_at: string | null;
  }>;
  offlinePlants: Array<{
    id: string;
    name: string;
    city: string | null;
    last_ts: string | null;
  }>;
  erroredAccounts: Array<{
    id: string;
    provider: string;
    label: string;
    status: string;
    last_error: string | null;
  }>;
  regionalAlerts: Array<{
    id: string;
    severity: string;
    status: string;
    opened_at: string;
    data: Record<string, unknown>;
  }>;
}

