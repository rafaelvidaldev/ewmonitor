export type ExportMode = "unrestricted" | "zero_export" | "limited" | null;
export interface PlantCapabilityInput {
  provider?: string | null;
  kind?: string | null;
  system_type?: string | null;
  has_battery?: boolean | null;
  has_meter?: boolean | null;
  battery_detected?: boolean;
  meter_detected?: boolean;
  micro_detected?: boolean;
  battery_soc?: string | number | null;
  battery_w?: string | number | null;
  grid_w?: string | number | null;
  load_w?: string | number | null;
  export_mode?: string | null;
}
function numeric(v: unknown): number | null {
  if ((typeof v !== "number" && typeof v !== "string") || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
export function batteryTelemetryPresent(input: Pick<PlantCapabilityInput, "battery_soc" | "battery_w">): boolean {
  const soc = numeric(input.battery_soc);
  const power = numeric(input.battery_w);
  // Zero placeholders alone do not confirm a connected battery.
  return (soc !== null && soc > 0 && soc <= 100) || (power !== null && Math.abs(power) > 50);
}
export function resolvePlantCapabilities(p: PlantCapabilityInput) {
  const hasBattery = Boolean(p.battery_detected || p.has_battery || p.kind === "hybrid" ||
    p.system_type === "hybrid" || batteryTelemetryPresent(p));
  const hasMeter = Boolean(p.meter_detected ||
    (p.has_meter ?? (numeric(p.grid_w) !== null || numeric(p.load_w) !== null)));
  const microinverter = Boolean(p.micro_detected || p.provider === "hoymiles" || p.system_type === "micro");
  const exportMode: ExportMode = p.export_mode === "zero_export" || p.export_mode === "limited" || p.export_mode === "unrestricted" ? p.export_mode : null;
  return { hasBattery, hasMeter, microinverter, exportMode,
    systemType: hasBattery ? "hybrid" as const : microinverter ? "micro" as const : "on_grid" as const };
}
