import { describe, expect, it } from "vitest";
import { formatAlertMessage } from "../notify/messages.js";

describe("formatAlertMessage — PT-BR customer-friendly texts", () => {
  it("formats grid_outage open with battery SOC cleanly", () => {
    const msg = formatAlertMessage({
      kind: "open",
      type: "grid_outage",
      severity: "alta",
      plantId: "p1",
      notifyAudience: "customer_and_team",
      data: { batterySoc: 78 },
    });

    expect(msg.title).toBe("Sem energia da rede elétrica");
    expect(msg.body).toBe(
      "Sem energia da rede elétrica. Sua casa está na bateria (78%)."
    );
  });

  it("formats grid_outage recovery message", () => {
    const msg = formatAlertMessage(
      {
        kind: "resolve",
        type: "grid_outage",
        plantId: "p1",
        notifyRecovery: true,
        notifyAudience: "customer_and_team",
        data: {},
      },
      { plantName: "Casa do João" }
    );

    expect(msg.title).toBe("Fornecimento da rede restabelecido");
    expect(msg.body).toContain("Casa do João");
  });

  it("formats low_battery_backup, no_communication, inverter_fault, zero_generation and regional_outage", () => {
    const lowBat = formatAlertMessage({
      kind: "open",
      type: "low_battery_backup",
      severity: "alta",
      notifyAudience: "customer_and_team",
      data: { batterySoc: 15 },
    });
    expect(lowBat.body).toContain("15%");

    const noComm = formatAlertMessage(
      {
        kind: "open",
        type: "no_communication",
        severity: "media",
        notifyAudience: "customer_and_team",
        data: { silenceMinutes: 40 },
      },
      { plantName: "Sítio Verde" }
    );
    expect(noComm.body).toContain("Sítio Verde");
    expect(noComm.body).toContain("40 min");

    const fault = formatAlertMessage(
      {
        kind: "open",
        type: "inverter_fault",
        severity: "alta",
        notifyAudience: "customer_and_team",
        data: {},
      },
      { plantName: "Sítio Verde" }
    );
    expect(fault.body).toContain("EnergieWende");

    const zero = formatAlertMessage(
      {
        kind: "open",
        type: "zero_generation",
        severity: "media",
        notifyAudience: "customer_and_team",
        data: {},
      },
      { plantName: "Sítio Verde" }
    );
    expect(zero.title).toBe("Sem geração solar");

    const regional = formatAlertMessage({
      kind: "open",
      type: "regional_outage",
      severity: "alta",
      city: "Videira",
      notifyAudience: "team_only",
      data: { city: "Videira", affectedCount: 4, windowMinutes: 15 },
    });
    expect(regional.title).toBe("Queda regional em Videira");
    expect(regional.body).toContain("4 usinas");
  });
});
