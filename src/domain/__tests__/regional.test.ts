import { describe, expect, it } from "vitest";
import { evaluateRegional } from "../alerts/regional.js";
import type { NormalizedReading, OpenAlert } from "../types.js";

function reading(
  ts: Date,
  workMode: NormalizedReading["workMode"],
  gridStatus: NormalizedReading["gridStatus"] = "on"
): NormalizedReading {
  return {
    providerPlantId: "P",
    ts,
    pvW: 0,
    loadW: 500,
    gridW: 0,
    batteryW: 500,
    batterySoc: 70,
    gridVoltageV: gridStatus === "off" ? 0 : 220,
    gridStatus,
    workMode,
    raw: {},
  };
}

describe("evaluateRegional — queda regional", () => {
  const now = new Date("2026-12-09T15:00:00-03:00");

  it("opens alta team_only alert when >= 3 distinct plants in the same city have explicit grid outage evidence within 15 min", () => {
    const res = evaluateRegional({
      now,
      plantsByCity: {
        Videira: [
          {
            plantId: "p1",
            plantName: "Usina 1",
            latestReading: reading(
              new Date("2026-12-09T14:55:00-03:00"),
              "backup",
              "off"
            ),
          },
          {
            plantId: "p2",
            plantName: "Usina 2",
            latestReading: reading(
              new Date("2026-12-09T14:50:00-03:00"),
              "backup",
              "off"
            ),
          },
          {
            plantId: "p3",
            plantName: "Usina 3",
            latestReading: reading(
              new Date("2026-12-09T14:52:00-03:00"),
              "backup",
              "off"
            ),
          },
        ],
      },
    });

    expect(res.toOpen).toHaveLength(1);
    expect(res.toOpen[0]).toMatchObject({
      kind: "open",
      type: "regional_outage",
      severity: "alta",
      city: "Videira",
      notifyAudience: "team_only",
      data: {
        city: "Videira",
        affectedCount: 3,
      },
    });
  });

  it("does NOT open when fewer than 3 plants are affected or readings are outside 15-min window", () => {
    const res = evaluateRegional({
      now,
      plantsByCity: {
        Videira: [
          {
            plantId: "p1",
            plantName: "Usina 1",
            latestReading: reading(
              new Date("2026-12-09T14:55:00-03:00"),
              "backup",
              "off"
            ),
          },
          {
            plantId: "p2",
            plantName: "Usina 2",
            latestReading: reading(
              new Date("2026-12-09T14:52:00-03:00"),
              "offline"
            ),
          },
          {
            plantId: "p3",
            plantName: "Usina 3 (antiga)",
            latestReading: reading(
              new Date("2026-12-09T14:40:00-03:00"), // 20 min ago -> outside 15 min window
              "backup",
              "off"
            ),
          },
        ],
        Cacador: [
          {
            plantId: "p4",
            plantName: "Usina 4",
            latestReading: reading(
              new Date("2026-12-09T14:55:00-03:00"),
              "backup",
              "off"
            ),
          },
          {
            plantId: "p5",
            plantName: "Usina 5",
            latestReading: reading(
              new Date("2026-12-09T14:55:00-03:00"),
              "backup",
              "off"
            ),
          },
        ],
      },
    });

    expect(res.toOpen).toHaveLength(0);
  });

  it("deduplicates open regional alert and resolves when city normalizes", () => {
    const openRegionalAlerts: OpenAlert[] = [
      {
        id: "reg-1",
        type: "regional_outage",
        severity: "alta",
        status: "aberto",
        openedAt: new Date("2026-12-09T14:45:00-03:00"),
        city: "Videira",
      },
    ];

    const stillDown = evaluateRegional({
      now,
      openRegionalAlerts,
      plantsByCity: {
        Videira: [
          {
            plantId: "p1",
            plantName: "Usina 1",
            latestReading: reading(
              new Date("2026-12-09T14:55:00-03:00"),
              "backup",
              "off"
            ),
          },
          {
            plantId: "p2",
            plantName: "Usina 2",
            latestReading: reading(
              new Date("2026-12-09T14:55:00-03:00"),
              "backup",
              "off"
            ),
          },
          {
            plantId: "p3",
            plantName: "Usina 3",
            latestReading: reading(
              new Date("2026-12-09T14:55:00-03:00"),
              "offline"
            ),
          },
        ],
      },
    });
    expect(stillDown.toOpen).toHaveLength(0);
    expect(stillDown.toResolve).toHaveLength(0);

    const recovered = evaluateRegional({
      now,
      openRegionalAlerts,
      plantsByCity: {
        Videira: [
          {
            plantId: "p1",
            plantName: "Usina 1",
            latestReading: reading(
              new Date("2026-12-09T14:58:00-03:00"),
              "normal",
              "on"
            ),
          },
          {
            plantId: "p2",
            plantName: "Usina 2",
            latestReading: reading(
              new Date("2026-12-09T14:58:00-03:00"),
              "normal",
              "on"
            ),
          },
          {
            plantId: "p3",
            plantName: "Usina 3",
            latestReading: reading(
              new Date("2026-12-09T14:58:00-03:00"),
              "backup",
              "off"
            ),
          },
        ],
      },
    });
    expect(recovered.toResolve).toHaveLength(1);
    expect(recovered.toResolve[0]).toMatchObject({
      type: "regional_outage",
      alertId: "reg-1",
      city: "Videira",
      notifyRecovery: true,
      notifyAudience: "team_only",
    });
  });
});
