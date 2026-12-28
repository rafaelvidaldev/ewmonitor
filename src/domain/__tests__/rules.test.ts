import { describe, expect, it } from "vitest";
import { evaluateAlerts } from "../alerts/rules.js";
import type {
  NormalizedReading,
  OpenAlert,
  PlantContext,
} from "../types.js";

const HYBRID_PLANT: PlantContext = {
  id: "plant-hybrid-1",
  tenantId: "tenant-ew",
  name: "Casa do João",
  kind: "hybrid",
  hasBattery: true,
  city: "Videira",
  timezone: "America/Sao_Paulo",
};

const ON_GRID_PLANT: PlantContext = {
  id: "plant-ongrid-1",
  tenantId: "tenant-ew",
  name: "Galpão Sul",
  kind: "on_grid",
  hasBattery: false,
  city: "Videira",
  timezone: "America/Sao_Paulo",
};

function makeReading(
  overrides: Partial<NormalizedReading> & { ts: Date }
): NormalizedReading {
  return {
    providerPlantId: "P-1",
    pvW: 3000,
    loadW: 1500,
    gridW: -1500,
    batteryW: 0,
    batterySoc: 80,
    gridVoltageV: 220,
    gridStatus: "on",
    workMode: "normal",
    raw: {},
    ...overrides,
  };
}

describe("evaluateAlerts — grid_outage (sem energia da rede)", () => {
  const now = new Date("2026-12-09T14:00:00-03:00");

  it("opens alta alert after 2 consecutive backup/grid-off readings on hybrid plant", () => {
    const res = evaluateAlerts({
      plant: HYBRID_PLANT,
      now,
      openAlerts: [],
      recentReadings: [
        makeReading({
          ts: new Date("2026-12-09T13:55:00-03:00"),
          gridStatus: "off",
          workMode: "backup",
          batterySoc: 78,
        }),
        makeReading({
          ts: new Date("2026-12-09T13:50:00-03:00"),
          gridStatus: "off",
          workMode: "backup",
          batterySoc: 80,
        }),
      ],
    });

    expect(res.toOpen).toHaveLength(1);
    expect(res.toOpen[0]).toMatchObject({
      kind: "open",
      type: "grid_outage",
      severity: "alta",
      plantId: HYBRID_PLANT.id,
      notifyAudience: "customer_and_team",
      data: { batterySoc: 78 },
    });
    expect(res.toResolve).toHaveLength(0);
  });

  it("respects grace period (carência): 1 reading in backup does NOT open alert", () => {
    const res = evaluateAlerts({
      plant: HYBRID_PLANT,
      now,
      openAlerts: [],
      recentReadings: [
        makeReading({
          ts: new Date("2026-12-09T13:55:00-03:00"),
          gridStatus: "off",
          workMode: "backup",
        }),
        makeReading({
          ts: new Date("2026-12-09T13:50:00-03:00"),
          gridStatus: "on",
          workMode: "normal",
        }),
      ],
    });

    expect(res.toOpen).toHaveLength(0);
  });

  it("does NOT open grid_outage for on_grid plants", () => {
    const res = evaluateAlerts({
      plant: ON_GRID_PLANT,
      now,
      openAlerts: [],
      recentReadings: [
        makeReading({
          ts: new Date("2026-12-09T13:55:00-03:00"),
          gridStatus: "off",
          workMode: "backup",
        }),
        makeReading({
          ts: new Date("2026-12-09T13:50:00-03:00"),
          gridStatus: "off",
          workMode: "backup",
        }),
      ],
    });

    expect(res.toOpen.find((a) => a.type === "grid_outage")).toBeUndefined();
  });

  it("deduplicates: does NOT open another grid_outage when one is already open", () => {
    const openAlerts: OpenAlert[] = [
      {
        id: "alert-1",
        type: "grid_outage",
        severity: "alta",
        status: "aberto",
        openedAt: new Date("2026-12-09T13:45:00-03:00"),
      },
    ];

    const res = evaluateAlerts({
      plant: HYBRID_PLANT,
      now,
      openAlerts,
      recentReadings: [
        makeReading({
          ts: new Date("2026-12-09T13:55:00-03:00"),
          gridStatus: "off",
          workMode: "backup",
        }),
        makeReading({
          ts: new Date("2026-12-09T13:50:00-03:00"),
          gridStatus: "off",
          workMode: "backup",
        }),
      ],
    });

    expect(res.toOpen).toHaveLength(0);
    expect(res.toResolve).toHaveLength(0);
  });

  it("auto-resolves and flags notifyRecovery when grid returns to on", () => {
    const openAlerts: OpenAlert[] = [
      {
        id: "alert-1",
        type: "grid_outage",
        severity: "alta",
        status: "aberto",
        openedAt: new Date("2026-12-09T13:45:00-03:00"),
      },
    ];

    const res = evaluateAlerts({
      plant: HYBRID_PLANT,
      now,
      openAlerts,
      recentReadings: [
        makeReading({
          ts: new Date("2026-12-09T13:58:00-03:00"),
          gridStatus: "on",
          workMode: "normal",
          batterySoc: 74,
        }),
        makeReading({ts: new Date("2026-12-09T13:53:00-03:00"), gridStatus: "on", workMode: "normal", batterySoc: 74}),
      ],
    });

    expect(res.toOpen).toHaveLength(0);
    expect(res.toResolve).toHaveLength(1);
    expect(res.toResolve[0]).toMatchObject({
      kind: "resolve",
      type: "grid_outage",
      alertId: "alert-1",
      notifyRecovery: true,
    });
  });
});

describe("evaluateAlerts — low_battery_backup (bateria baixa no backup)", () => {
  const now = new Date("2026-12-09T14:00:00-03:00");

  it("opens alta alert when backup is active and SOC < 20%", () => {
    const res = evaluateAlerts({
      plant: HYBRID_PLANT,
      now,
      openAlerts: [],
      recentReadings: [
        makeReading({
          ts: new Date("2026-12-09T13:58:00-03:00"),
          gridStatus: "off",
          workMode: "backup",
          batterySoc: 18,
        }),
        makeReading({ts: new Date("2026-12-09T13:53:00-03:00"), gridStatus: "off", workMode: "backup", batterySoc: 19}),
      ],
    });

    const lowBat = res.toOpen.find((a) => a.type === "low_battery_backup");
    expect(lowBat).toBeDefined();
    expect(lowBat?.severity).toBe("alta");
    expect(lowBat?.data.batterySoc).toBe(18);
  });

  it("does NOT open when SOC >= 20% or when grid is on", () => {
    const resHealthySoc = evaluateAlerts({
      plant: HYBRID_PLANT,
      now,
      openAlerts: [],
      recentReadings: [
        makeReading({
          ts: new Date("2026-12-09T13:58:00-03:00"),
          gridStatus: "off",
          workMode: "backup",
          batterySoc: 20,
        }),
      ],
    });
    expect(
      resHealthySoc.toOpen.find((a) => a.type === "low_battery_backup")
    ).toBeUndefined();

    const resGridOn = evaluateAlerts({
      plant: HYBRID_PLANT,
      now,
      openAlerts: [],
      recentReadings: [
        makeReading({
          ts: new Date("2026-12-09T13:58:00-03:00"),
          gridStatus: "on",
          workMode: "normal",
          batterySoc: 10,
        }),
      ],
    });
    expect(
      resGridOn.toOpen.find((a) => a.type === "low_battery_backup")
    ).toBeUndefined();
  });

  it("deduplicates and auto-resolves when backup ends or SOC recovers", () => {
    const openAlerts: OpenAlert[] = [
      {
        id: "alert-bat",
        type: "low_battery_backup",
        severity: "alta",
        status: "aberto",
        openedAt: new Date("2026-12-09T13:50:00-03:00"),
      },
    ];

    const dup = evaluateAlerts({
      plant: HYBRID_PLANT,
      now,
      openAlerts,
      recentReadings: [
        makeReading({
          ts: new Date("2026-12-09T13:58:00-03:00"),
          gridStatus: "off",
          workMode: "backup",
          batterySoc: 14,
        }),
      ],
    });
    expect(
      dup.toOpen.find((a) => a.type === "low_battery_backup")
    ).toBeUndefined();

    const resolved = evaluateAlerts({
      plant: HYBRID_PLANT,
      now,
      openAlerts,
      recentReadings: [
        makeReading({
          ts: new Date("2026-12-09T13:58:00-03:00"),
          gridStatus: "on",
          workMode: "normal",
          batterySoc: 16,
        }),
        makeReading({ts: new Date("2026-12-09T13:53:00-03:00"), gridStatus: "on", workMode: "normal", batterySoc: 16}),
      ],
    });
    expect(
      resolved.toResolve.find((a) => a.type === "low_battery_backup")
    ).toBeDefined();
  });
});

describe("evaluateAlerts — no_communication (sem comunicação)", () => {
  it("opens media alert when silent >= 30 min during 07:00-18:00 in plant timezone", () => {
    const now = new Date("2026-12-09T10:30:00-03:00");
    const res = evaluateAlerts({
      plant: HYBRID_PLANT,
      now,
      openAlerts: [],
      recentReadings: [
        makeReading({ ts: new Date("2026-12-09T09:55:00-03:00") }), // 35 min ago
      ],
    });

    expect(res.toOpen).toHaveLength(1);
    expect(res.toOpen[0]).toMatchObject({
      type: "no_communication",
      severity: "media",
    });
  });

  it("respects grace period: 25 min silence does NOT open alert", () => {
    const now = new Date("2026-12-09T10:30:00-03:00");
    const res = evaluateAlerts({
      plant: HYBRID_PLANT,
      now,
      openAlerts: [],
      recentReadings: [
        makeReading({ ts: new Date("2026-12-09T10:05:00-03:00") }), // 25 min ago
      ],
    });

    expect(res.toOpen).toHaveLength(0);
  });

  it("does NOT open at night (before 07:00 or from 18:00 onward)", () => {
    const nightNow = new Date("2026-12-09T22:00:00-03:00");
    const earlyMorningNow = new Date("2026-12-09T06:30:00-03:00");

    const nightRes = evaluateAlerts({
      plant: HYBRID_PLANT,
      now: nightNow,
      openAlerts: [],
      recentReadings: [
        makeReading({ ts: new Date("2026-12-09T20:00:00-03:00") }),
      ],
    });
    expect(nightRes.toOpen).toHaveLength(0);

    const earlyRes = evaluateAlerts({
      plant: HYBRID_PLANT,
      now: earlyMorningNow,
      openAlerts: [],
      recentReadings: [],
    });
    expect(earlyRes.toOpen).toHaveLength(0);
  });

  it("deduplicates and auto-resolves when fresh reading arrives", () => {
    const now = new Date("2026-12-09T11:00:00-03:00");
    const openAlerts: OpenAlert[] = [
      {
        id: "alert-comm",
        type: "no_communication",
        severity: "media",
        status: "aberto",
        openedAt: new Date("2026-12-09T10:30:00-03:00"),
      },
    ];

    const dup = evaluateAlerts({
      plant: HYBRID_PLANT,
      now,
      openAlerts,
      recentReadings: [
        makeReading({ ts: new Date("2026-12-09T10:00:00-03:00") }),
      ],
    });
    expect(dup.toOpen).toHaveLength(0);
    expect(dup.toResolve).toHaveLength(0);

    const resolved = evaluateAlerts({
      plant: HYBRID_PLANT,
      now,
      openAlerts,
      recentReadings: [
        makeReading({ ts: new Date("2026-12-09T10:58:00-03:00") }),
      ],
    });
    expect(resolved.toResolve).toHaveLength(1);
    expect(resolved.toResolve[0]).toMatchObject({
      type: "no_communication",
      alertId: "alert-comm",
      notifyRecovery: true,
    });
  });
});

describe("evaluateAlerts — inverter_fault (falha do inversor)", () => {
  const now = new Date("2026-12-09T14:00:00-03:00");

  it("opens alta alert when work_mode is fault, deduplicates, and resolves when normal", () => {
    const opened = evaluateAlerts({
      plant: ON_GRID_PLANT,
      now,
      openAlerts: [],
      recentReadings: [
        makeReading({
          ts: new Date("2026-12-09T13:58:00-03:00"),
          workMode: "fault",
        }),
        makeReading({ts: new Date("2026-12-09T13:53:00-03:00"), workMode: "fault"}),
      ],
    });
    expect(opened.toOpen).toHaveLength(1);
    expect(opened.toOpen[0]).toMatchObject({
      type: "inverter_fault",
      severity: "alta",
    });

    const openAlerts: OpenAlert[] = [
      {
        id: "alert-fault",
        type: "inverter_fault",
        severity: "alta",
        status: "aberto",
        openedAt: new Date("2026-12-09T13:50:00-03:00"),
      },
    ];

    const dup = evaluateAlerts({
      plant: ON_GRID_PLANT,
      now,
      openAlerts,
      recentReadings: [
        makeReading({
          ts: new Date("2026-12-09T13:59:00-03:00"),
          workMode: "fault",
        }),
      ],
    });
    expect(dup.toOpen).toHaveLength(0);

    const resolved = evaluateAlerts({
      plant: ON_GRID_PLANT,
      now,
      openAlerts,
      recentReadings: [
        makeReading({
          ts: new Date("2026-12-09T13:59:00-03:00"),
          workMode: "normal",
        }),
        makeReading({ts: new Date("2026-12-09T13:54:00-03:00"), workMode: "normal"}),
      ],
    });
    expect(resolved.toResolve).toHaveLength(1);
    expect(resolved.toResolve[0]).toMatchObject({
      type: "inverter_fault",
      alertId: "alert-fault",
      notifyRecovery: true,
    });
  });
});

describe("evaluateAlerts — zero_generation (geração zero de dia)", () => {
  it("opens media alert after 3 consecutive online readings with pv_w = 0 between 09:00 and 16:00", () => {
    const now = new Date("2026-12-09T12:15:00-03:00");
    const res = evaluateAlerts({
      plant: ON_GRID_PLANT,
      now,
      openAlerts: [],
      recentReadings: [
        makeReading({ ts: new Date("2026-12-09T12:10:00-03:00"), pvW: 0 }),
        makeReading({ ts: new Date("2026-12-09T12:05:00-03:00"), pvW: 0 }),
        makeReading({ ts: new Date("2026-12-09T12:00:00-03:00"), pvW: 0 }),
      ],
    });

    expect(res.toOpen).toHaveLength(1);
    expect(res.toOpen[0]).toMatchObject({
      type: "zero_generation",
      severity: "media",
    });
  });

  it("respects grace period (2 readings = no alert) and ignores offline plants", () => {
    const now = new Date("2026-12-09T12:15:00-03:00");

    const onlyTwo = evaluateAlerts({
      plant: ON_GRID_PLANT,
      now,
      openAlerts: [],
      recentReadings: [
        makeReading({ ts: new Date("2026-12-09T12:10:00-03:00"), pvW: 0 }),
        makeReading({ ts: new Date("2026-12-09T12:05:00-03:00"), pvW: 0 }),
        makeReading({ ts: new Date("2026-12-09T12:00:00-03:00"), pvW: 1200 }),
      ],
    });
    expect(onlyTwo.toOpen).toHaveLength(0);

    const offlinePlant = evaluateAlerts({
      plant: ON_GRID_PLANT,
      now,
      openAlerts: [],
      recentReadings: [
        makeReading({
          ts: new Date("2026-12-09T12:10:00-03:00"),
          pvW: 0,
          workMode: "offline",
        }),
        makeReading({
          ts: new Date("2026-12-09T12:05:00-03:00"),
          pvW: 0,
          workMode: "offline",
        }),
        makeReading({
          ts: new Date("2026-12-09T12:00:00-03:00"),
          pvW: 0,
          workMode: "offline",
        }),
      ],
    });
    expect(offlinePlant.toOpen).toHaveLength(0);
  });

  it("does NOT open outside 09:00-16:00 (e.g. night or early morning)", () => {
    const nightNow = new Date("2026-12-09T20:15:00-03:00");
    const res = evaluateAlerts({
      plant: ON_GRID_PLANT,
      now: nightNow,
      openAlerts: [],
      recentReadings: [
        makeReading({ ts: new Date("2026-12-09T20:10:00-03:00"), pvW: 0 }),
        makeReading({ ts: new Date("2026-12-09T20:05:00-03:00"), pvW: 0 }),
        makeReading({ ts: new Date("2026-12-09T20:00:00-03:00"), pvW: 0 }),
      ],
    });
    expect(res.toOpen).toHaveLength(0);
  });

  it("auto-resolves when generation resumes and supports custom params", () => {
    const now = new Date("2026-12-09T12:15:00-03:00");
    const openAlerts: OpenAlert[] = [
      {
        id: "alert-zero",
        type: "zero_generation",
        severity: "media",
        status: "aberto",
        openedAt: new Date("2026-12-09T12:00:00-03:00"),
      },
    ];

    const resolved = evaluateAlerts({
      plant: ON_GRID_PLANT,
      now,
      openAlerts,
      recentReadings: [
        makeReading({ ts: new Date("2026-12-09T12:14:00-03:00"), pvW: 450 }),
        makeReading({ ts: new Date("2026-12-09T12:09:00-03:00"), pvW: 450 }),
      ],
    });
    expect(resolved.toResolve).toHaveLength(1);
    expect(resolved.toResolve[0].type).toBe("zero_generation");

    // Custom params: require only 1 consecutive reading for grid_outage
    const customRes = evaluateAlerts({
      plant: HYBRID_PLANT,
      now,
      openAlerts: [],
      params: { gridOutage: { consecutiveReadings: 1 } },
      recentReadings: [
        makeReading({
          ts: new Date("2026-12-09T12:14:00-03:00"),
          gridStatus: "off",
          workMode: "backup",
        }),
      ],
    });
    expect(customRes.toOpen.some((a) => a.type === "grid_outage")).toBe(true);
  });
});
