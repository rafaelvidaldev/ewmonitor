import type { TelemetryMetadata } from "./telemetry";
export interface MpptPoint {
  index: number;
  voltageV: number | null;
  currentA: number | null;
  powerW: number | null;
}

export interface InverterReadingRow {
  device_id: string;
  ts: string;
  ac_power_w: string | null;
  dc_power_w: string | null;
  temperature_c: string | null;
  efficiency_pct: string | null;
  grid_voltage_v: string | null;
  mppts: MpptPoint[];
}

export interface MpptConfigRow {
  device_id: string;
  mppt_index: number;
  connected: boolean;
  label: string | null;
}

export interface ElectricalSnapshot {
  deviceId: string;
  recordedAt: string | null;
  measuredAt: string | null;
  receivedAt: string | null;
  timestampSource: "measurement" | "received" | "unknown";
  recordState: "recent" | "stale" | "offline" | "missing";
  quantities: Array<{
    conductor: "R" | "S" | "T" | "RS" | "ST" | "TR" | "N" | "PE";
    quantity: "voltage" | "current"; value: number; unit: "V" | "A";
    reference: "phase-neutral" | "phase-phase" | "unconfirmed" | "not-applicable";
  }>;
}
export interface PlantDetailData {
  deviceElectrical?: ElectricalSnapshot[];
  telemetry?: TelemetryMetadata | null;
  plant: {
    id: string;
    name: string;
    kwp: string | null;
    kind: "on_grid" | "hybrid";
    has_battery: boolean;
    city: string | null;
    timezone?: string | null;
    provider?: string | null;
    system_type?: "on_grid" | "hybrid" | "micro" | null;
    has_meter?: boolean | null;
    export_mode?: "zero_export" | "limited" | "unrestricted" | null;
    export_config_supported?: boolean;
    capabilities?: { hasBattery: boolean; hasMeter: boolean; microinverter: boolean; exportMode?: "zero_export" | "limited" | "unrestricted" | null };
  };
  range: "day" | "week" | "month";
  devices: Array<{
    id: string;
    provider_device_id: string;
    kind: "inverter" | "battery" | "meter" | "other";
    model: string | null;
    serial: string | null;
  }>;
  mpptConfigs: MpptConfigRow[];
  inverterReadings: InverterReadingRow[];
  readings: Array<{
    ts: string;
    pv_w: string | null;
    load_w: string | null;
    battery_soc: string | null;
    grid_voltage_v: string | null;
    grid_status: string;
    work_mode: string;
  }>;
  latestReading?: PlantDetailData["readings"][number] | null;
  prevDayReadings?: Array<{ ts: string; pv_w: string | null }>;
  dailyEnergy: Array<{
    day: string;
    generated_kwh: string | null;
    consumed_kwh?: string | null;
    exported_kwh?: string | null;
    imported_kwh?: string | null;
  }>;
  alerts: Array<{
    id: string;
    type: string;
    severity: "info" | "media" | "alta";
    status: "aberto" | "reconhecido" | "resolvido";
    opened_at: string;
    data: Record<string, unknown>;
  }>;
  latestRaw?: {
    station?: { dataItemMap?: Record<string, unknown> };
    dataItemMap?: Record<string, unknown>;
    datas?: Array<{ variable: string; unit?: string; value: string | number | null }>;
    _ew_timestamp_source?: "measurement" | "received";
    time?: string;
  } | null;
}

