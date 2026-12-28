import type { PartialAlertRuleParams } from "../domain/alerts/params.js";
import type { AlertType } from "../domain/types.js";
import { boundedText, HttpError, parseBoolean, parseRecord } from "./security.js";
import type { SupportedProvider } from "../services/provider-egress.js";

const ALERT_TYPES = [
  "grid_outage", "low_battery_backup", "no_communication", "inverter_fault",
  "zero_generation", "regional_outage", "string_loss", "string_deviation",
] as const;

export function parseAlertType(value: unknown): AlertType {
  if (!ALERT_TYPES.some((item) => item === value)) throw new HttpError(400, "Tipo de alerta inválido.");
  return value as AlertType;
}

export function parseQuietTime(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value)) {
    throw new HttpError(400, "Horário de silêncio inválido. Use HH:MM.");
  }
  return value;
}

export function parsePlantConfig(value: unknown): Record<string, unknown> | null {
  if (value === null || value === undefined) return null;
  const cfg = parseRecord(value, "plantConfig");
  const props = ["casa", "solo", "galpao"];
  const systems = ["on_grid", "hybrid", "micro"];
  if (cfg.propertyType !== undefined && !props.includes(cfg.propertyType as string)) {
    throw new HttpError(400, "Tipo de propriedade inválido.");
  }
  if (cfg.systemType !== undefined && !systems.includes(cfg.systemType as string)) {
    throw new HttpError(400, "Tipo de sistema inválido.");
  }
  if (cfg.hasMeter !== undefined && cfg.hasMeter !== null && typeof cfg.hasMeter !== "boolean") {
    throw new HttpError(400, "hasMeter deve ser booleano ou null.");
  }
  if (Object.keys(cfg).some(k => !["propertyType", "systemType", "hasMeter"].includes(k))) {
    throw new HttpError(400, "Configuração de usina contém campo desconhecido.");
  }
  return cfg;
}

type Rule = readonly [min: number, max: number, integer?: boolean] | "severity";
const INT = (min: number, max: number): Rule => [min, max, true];
const DECIMAL = (min: number, max: number): Rule => [min, max];
const SUN_HOUR = INT(0, 23);
const RULES: Record<string, Record<string, Rule>> = {
  gridOutage: { consecutiveReadings: INT(1, 6), severity: "severity" },
  lowBatteryBackup: { socThresholdPct: DECIMAL(0, 100), severity: "severity" },
  noCommunication: { maxSilenceMinutes: INT(1, 1440), windowStartHour: SUN_HOUR, windowEndHour: SUN_HOUR, severity: "severity" },
  inverterFault: { severity: "severity" },
  zeroGeneration: { consecutiveReadings: INT(1, 6), windowStartHour: SUN_HOUR, windowEndHour: SUN_HOUR, maxPvW: DECIMAL(0, 100000000), severity: "severity" },
  regionalOutage: { minAffectedPlants: INT(1, 100000), windowMinutes: INT(1, 1440), severity: "severity" },
  stringDiagnostics: { windowStartHour: SUN_HOUR, windowEndHour: SUN_HOUR, minInverterPowerW: DECIMAL(0, 100000000), minActiveCurrentA: DECIMAL(0, 10000), minBaselineSamples: INT(1, 10000), consecutiveCycles: INT(1, 10), warningDeviationPct: DECIMAL(0, 100), criticalDeviationPct: DECIMAL(0, 100) },
};

export function parseAlertParams(value: unknown): PartialAlertRuleParams {
  const params = parseRecord(value, "params");
  const validated: Record<string, Record<string, unknown>> = {};
  for (const [group, fields] of Object.entries(params)) {
    const rules = Object.hasOwn(RULES, group) ? RULES[group] : undefined;
    if (!rules) throw new HttpError(400, "Grupo de parâmetros inválido.");
    const groupRecord = parseRecord(fields, group);
    validated[group] = {};
    for (const [field, val] of Object.entries(groupRecord)) {
      const rule = Object.hasOwn(rules, field) ? rules[field] : undefined;
      if (!rule) throw new HttpError(400, "Parâmetro de alerta inválido.");
      if (rule === "severity") {
        if (!["info", "media", "alta"].includes(val as string)) throw new HttpError(400, "Severidade inválida.");
      } else {
        const [min, max, integer] = rule;
        if (typeof val !== "number" || !Number.isFinite(val) || val < min || val > max || (integer && !Number.isInteger(val))) {
          throw new HttpError(400, `Parâmetro ${group}.${field} fora do intervalo permitido.`);
        }
      }
      validated[group][field] = val;
    }
  }
  return validated as PartialAlertRuleParams;
}

export function parseAlertMode(record: Record<string, unknown>) {
  const generationEnabled = parseBoolean(record.generationEnabled, "generationEnabled");
  const notificationsEnabled = parseBoolean(record.notificationsEnabled, "notificationsEnabled");
  if (!generationEnabled && notificationsEnabled) {
    throw new HttpError(400, "Não é possível notificar com a geração de alertas pausada.");
  }
  return { generationEnabled, notificationsEnabled };
}

export function parseProviderCredentials(provider: SupportedProvider, value: unknown): Record<string, unknown> {
  const record = parseRecord(value, "credentials");
  const required: Record<SupportedProvider, string[]> = {
    huawei: ["userName", "systemCode"], foxess: ["apiKey"], fronius: ["accessKeyId", "accessKeyValue"], intelbras: ["email", "plus"],
  };
  const extras = provider === "fronius" ? ["userId", "password"] : [];
  const normalized: Record<string, unknown> = {};
  for (const key of required[provider]) {
    // Credentials may be exact strings, so validate length without trimming contents.
    boundedText(record[key], key, 4096);
    normalized[key] = record[key];
  }
  for (const key of extras) if (record[key] !== undefined && record[key] !== "") {
    boundedText(record[key], key, 4096);
    normalized[key] = record[key];
  }
  return normalized;
}

export function parseTariff(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  // UI accepts localized decimal strings as well as JSON numbers.
  if (typeof value !== "number" && typeof value !== "string") throw new HttpError(400, "Tarifa inválida.");
  const amount = typeof value === "number" ? value : Number(value.replace(",", "."));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 9999.9999) {
    throw new HttpError(400, "Tarifa deve ser positiva e inferior a 10.000.");
  }
  return amount;
}
