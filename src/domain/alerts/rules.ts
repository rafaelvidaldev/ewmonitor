import type {
  AlertEvaluationResult,
  AlertOpenAction,
  AlertResolveAction,
  AlertType,
  NormalizedReading,
  OpenAlert,
  PlantContext,
} from "../types.js";
import {
  mergeAlertParams,
  type AlertRuleParams,
  type PartialAlertRuleParams,
} from "./params.js";

export interface EvaluateAlertsInput {
  plant: PlantContext;
  recentReadings: NormalizedReading[];
  openAlerts: OpenAlert[];
  now: Date;
  params?: PartialAlertRuleParams;
}

export function getLocalMinutesOfDay(date: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const hourPart = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minutePart = Number(
    parts.find((p) => p.type === "minute")?.value ?? "0"
  );
  // Some runtimes return 24 for midnight in en-GB
  const hour = hourPart === 24 ? 0 : hourPart;
  return hour * 60 + minutePart;
}

export function isWithinLocalHourWindow(
  date: Date,
  timeZone: string,
  startHour: number,
  endHour: number
): boolean {
  const mins = getLocalMinutesOfDay(date, timeZone);
  return mins >= startHour * 60 && mins < endHour * 60;
}

function isGridOutageReading(reading: NormalizedReading): boolean {
  return reading.gridStatus === "off" || reading.workMode === "backup";
}

function isPlantOnlineReading(reading: NormalizedReading): boolean {
  return reading.workMode !== "offline" && reading.workMode !== "fault";
}

export function evaluateAlerts(
  input: EvaluateAlertsInput
): AlertEvaluationResult {
  const params: AlertRuleParams = mergeAlertParams(input.params);
  const { plant, openAlerts, now } = input;
  const tz = plant.timezone || "America/Sao_Paulo";

  // Sort readings newest-first without mutating caller input
  const sorted = [...input.recentReadings].sort(
    (a, b) => b.ts.getTime() - a.ts.getTime()
  );
  const latest = sorted[0] ?? null;

  const findOpen = (type: AlertType): OpenAlert | undefined =>
    openAlerts.find((a) => a.type === type);

  const toOpen: AlertOpenAction[] = [];
  const toResolve: AlertResolveAction[] = [];

  // ------------------------------------------------------------------
  // 1. Sem energia da rede (grid_outage) — hybrid plants
  // ------------------------------------------------------------------
  if (plant.kind === "hybrid") {
    const openGridOutage = findOpen("grid_outage");
    const needed = params.gridOutage.consecutiveReadings;

    if (sorted.length >= needed) {
      const windowReadings = sorted.slice(0, needed);
      const allOutage = windowReadings.every(isGridOutageReading);

      if (allOutage && !openGridOutage && latest) {
        toOpen.push({
          kind: "open",
          type: "grid_outage",
          severity: params.gridOutage.severity,
          plantId: plant.id,
          notifyAudience: "customer_and_team",
          data: {
            batterySoc: latest.batterySoc,
            gridStatus: latest.gridStatus,
            workMode: latest.workMode,
            consecutiveReadings: needed,
          },
        });
      }
    }

    if (
      openGridOutage &&
      latest &&
      latest.gridStatus === "on" &&
      latest.workMode !== "backup"
    ) {
      toResolve.push({
        kind: "resolve",
        type: "grid_outage",
        alertId: openGridOutage.id,
        plantId: plant.id,
        notifyRecovery: true,
        notifyAudience: "customer_and_team",
        data: {
          batterySoc: latest.batterySoc,
          gridStatus: latest.gridStatus,
          workMode: latest.workMode,
        },
      });
    }
  }

  // ------------------------------------------------------------------
  // 2. Bateria baixa no backup (low_battery_backup) — hybrid / battery
  // ------------------------------------------------------------------
  if (plant.kind === "hybrid" || plant.hasBattery) {
    const openLowBattery = findOpen("low_battery_backup");
    const backupActive = latest !== null && isGridOutageReading(latest);
    const soc = latest?.batterySoc ?? null;
    const isLowSoc =
      soc !== null && soc < params.lowBatteryBackup.socThresholdPct;

    if (backupActive && isLowSoc && !openLowBattery) {
      toOpen.push({
        kind: "open",
        type: "low_battery_backup",
        severity: params.lowBatteryBackup.severity,
        plantId: plant.id,
        notifyAudience: "customer_and_team",
        data: {
          batterySoc: soc,
          thresholdPct: params.lowBatteryBackup.socThresholdPct,
        },
      });
    } else if (
      openLowBattery &&
      latest &&
      (!backupActive ||
        (soc !== null && soc >= params.lowBatteryBackup.socThresholdPct))
    ) {
      toResolve.push({
        kind: "resolve",
        type: "low_battery_backup",
        alertId: openLowBattery.id,
        plantId: plant.id,
        notifyRecovery: false,
        notifyAudience: "customer_and_team",
        data: {
          batterySoc: soc,
          backupActive,
        },
      });
    }
  }

  // ------------------------------------------------------------------
  // 3. Sem comunicação (no_communication) — 07:00 to 18:00 plant TZ
  // ------------------------------------------------------------------
  {
    const openNoComm = findOpen("no_communication");
    const silenceMinutes = latest
      ? (now.getTime() - latest.ts.getTime()) / 60_000
      : Number.POSITIVE_INFINITY;
    const inDayWindow = isWithinLocalHourWindow(
      now,
      tz,
      params.noCommunication.windowStartHour,
      params.noCommunication.windowEndHour
    );

    if (
      inDayWindow &&
      silenceMinutes >= params.noCommunication.maxSilenceMinutes &&
      !openNoComm
    ) {
      toOpen.push({
        kind: "open",
        type: "no_communication",
        severity: params.noCommunication.severity,
        plantId: plant.id,
        notifyAudience: "customer_and_team",
        data: {
          lastReadingAt: latest ? latest.ts.toISOString() : null,
          silenceMinutes: Number.isFinite(silenceMinutes)
            ? Math.round(silenceMinutes)
            : null,
        },
      });
    } else if (
      openNoComm &&
      latest &&
      silenceMinutes < params.noCommunication.maxSilenceMinutes &&
      latest.workMode !== "offline"
    ) {
      toResolve.push({
        kind: "resolve",
        type: "no_communication",
        alertId: openNoComm.id,
        plantId: plant.id,
        notifyRecovery: true,
        notifyAudience: "customer_and_team",
        data: {
          lastReadingAt: latest.ts.toISOString(),
        },
      });
    }
  }

  // ------------------------------------------------------------------
  // 4. Falha do inversor (inverter_fault)
  // ------------------------------------------------------------------
  {
    const openFault = findOpen("inverter_fault");
    if (latest && latest.workMode === "fault" && !openFault) {
      toOpen.push({
        kind: "open",
        type: "inverter_fault",
        severity: params.inverterFault.severity,
        plantId: plant.id,
        notifyAudience: "customer_and_team",
        data: {
          workMode: latest.workMode,
          ts: latest.ts.toISOString(),
        },
      });
    } else if (
      openFault &&
      latest &&
      latest.workMode !== "fault" &&
      latest.workMode !== "unknown"
    ) {
      toResolve.push({
        kind: "resolve",
        type: "inverter_fault",
        alertId: openFault.id,
        plantId: plant.id,
        notifyRecovery: true,
        notifyAudience: "customer_and_team",
        data: {
          workMode: latest.workMode,
          ts: latest.ts.toISOString(),
        },
      });
    }
  }

  // ------------------------------------------------------------------
  // 5. Geração zero de dia (zero_generation) — 09:00 to 16:00 plant TZ
  // ------------------------------------------------------------------
  {
    const openZeroGen = findOpen("zero_generation");
    const needed = params.zeroGeneration.consecutiveReadings;
    const inSolarWindow = isWithinLocalHourWindow(
      now,
      tz,
      params.zeroGeneration.windowStartHour,
      params.zeroGeneration.windowEndHour
    );

    if (inSolarWindow && sorted.length >= needed && !openZeroGen) {
      const windowReadings = sorted.slice(0, needed);
      const allZeroOnlineInWindow = windowReadings.every(
        (r) =>
          isPlantOnlineReading(r) &&
          r.pvW !== null &&
          r.pvW <= params.zeroGeneration.maxPvW &&
          isWithinLocalHourWindow(
            r.ts,
            tz,
            params.zeroGeneration.windowStartHour,
            params.zeroGeneration.windowEndHour
          )
      );

      if (allZeroOnlineInWindow) {
        toOpen.push({
          kind: "open",
          type: "zero_generation",
          severity: params.zeroGeneration.severity,
          plantId: plant.id,
          notifyAudience: "customer_and_team",
          data: {
            consecutiveReadings: needed,
            pvW: latest?.pvW ?? 0,
          },
        });
      }
    } else if (
      openZeroGen &&
      latest &&
      latest.pvW !== null &&
      latest.pvW > params.zeroGeneration.maxPvW
    ) {
      toResolve.push({
        kind: "resolve",
        type: "zero_generation",
        alertId: openZeroGen.id,
        plantId: plant.id,
        notifyRecovery: false,
        notifyAudience: "customer_and_team",
        data: {
          pvW: latest.pvW,
        },
      });
    }
  }

  return { toOpen, toResolve };
}
