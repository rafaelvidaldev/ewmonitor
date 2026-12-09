import type { AlertSeverity } from "../types.js";

export interface AlertRuleParams {
  gridOutage: {
    consecutiveReadings: number;
    severity: AlertSeverity;
  };
  lowBatteryBackup: {
    socThresholdPct: number;
    severity: AlertSeverity;
  };
  noCommunication: {
    maxSilenceMinutes: number;
    windowStartHour: number;
    windowEndHour: number;
    severity: AlertSeverity;
  };
  inverterFault: {
    severity: AlertSeverity;
  };
  zeroGeneration: {
    consecutiveReadings: number;
    windowStartHour: number;
    windowEndHour: number;
    maxPvW: number;
    severity: AlertSeverity;
  };
  regionalOutage: {
    minAffectedPlants: number;
    windowMinutes: number;
    severity: AlertSeverity;
  };
}

export const DEFAULT_ALERT_PARAMS: AlertRuleParams = {
  gridOutage: {
    consecutiveReadings: 2,
    severity: "alta",
  },
  lowBatteryBackup: {
    socThresholdPct: 20,
    severity: "alta",
  },
  noCommunication: {
    maxSilenceMinutes: 30,
    windowStartHour: 7,
    windowEndHour: 18,
    severity: "media",
  },
  inverterFault: {
    severity: "alta",
  },
  zeroGeneration: {
    consecutiveReadings: 3,
    windowStartHour: 9,
    windowEndHour: 16,
    maxPvW: 0,
    severity: "media",
  },
  regionalOutage: {
    minAffectedPlants: 3,
    windowMinutes: 15,
    severity: "alta",
  },
};

export type PartialAlertRuleParams = {
  [K in keyof AlertRuleParams]?: Partial<AlertRuleParams[K]>;
};

export function mergeAlertParams(
  overrides?: PartialAlertRuleParams
): AlertRuleParams {
  if (!overrides) return DEFAULT_ALERT_PARAMS;
  return {
    gridOutage: { ...DEFAULT_ALERT_PARAMS.gridOutage, ...overrides.gridOutage },
    lowBatteryBackup: {
      ...DEFAULT_ALERT_PARAMS.lowBatteryBackup,
      ...overrides.lowBatteryBackup,
    },
    noCommunication: {
      ...DEFAULT_ALERT_PARAMS.noCommunication,
      ...overrides.noCommunication,
    },
    inverterFault: {
      ...DEFAULT_ALERT_PARAMS.inverterFault,
      ...overrides.inverterFault,
    },
    zeroGeneration: {
      ...DEFAULT_ALERT_PARAMS.zeroGeneration,
      ...overrides.zeroGeneration,
    },
    regionalOutage: {
      ...DEFAULT_ALERT_PARAMS.regionalOutage,
      ...overrides.regionalOutage,
    },
  };
}
