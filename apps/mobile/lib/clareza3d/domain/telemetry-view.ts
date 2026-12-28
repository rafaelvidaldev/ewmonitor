import { readingFreshness } from "./freshness";
import { readingNumber } from "./monitoring-view";

/** Additive API v2. Keep the native-app wire shape compatible with v1 servers. */
type Metric = { value: number | null; unit: string; quality: "reported" | "missing" | "invalid" | "unverified_direction" };
export interface MobileTelemetryV2 {
  schemaVersion: 2;
  recordedAt: string | null;
  measuredAt: string | null;
  receivedAt: string | null;
  timestampSource: "measurement" | "received" | "unknown";
  recordState: "recent" | "stale" | "offline" | "missing";
  metrics: {
    photovoltaicPower: Metric;
    consumptionPower: Metric;
    gridExportPower: Metric;
    batteryChargePower: Metric;
    batteryStateOfCharge: Metric;
    gridVoltage: Metric;
  };
  operational: { gridStatus: string; workMode: string; current: boolean };
}

export function reportedMetric(metric: Metric | undefined, unit: string): number | null {
  return metric?.quality === "reported" && metric.unit === unit ? readingNumber(metric.value) : null;
}

type Source = { last_ts?: string | null; telemetry?: MobileTelemetryV2; pv_w?: string | number | null };
export function telemetryFreshness(plant: Source | null | undefined, now = Date.now()) {
  const telemetry = plant?.telemetry;
  const stamp = telemetry?.schemaVersion === 2 ? telemetry.recordedAt : plant?.last_ts;
  const source = telemetry?.timestampSource ?? "unknown";
  const freshness = readingFreshness(stamp, now);
  const label = source === "measurement" ? "Última medição" : source === "received" ? "Último recebimento" : "Último registro";
  return {
    ...freshness,
    text: freshness.text.replace("Última leitura", label),
    measured: source === "measurement",
    operationalCurrent: freshness.state === "fresh" && source === "measurement" && telemetry?.operational.current === true,
  };
}

export function reportedPvW(plant: Source | null | undefined): number | null {
  const value = plant?.telemetry?.schemaVersion === 2 ? reportedMetric(plant.telemetry.metrics.photovoltaicPower, "W") : readingNumber(plant?.pv_w);
  return value !== null && value >= 0 ? value : null;
}
