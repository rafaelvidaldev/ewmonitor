import { describe, expect, it, vi } from "vitest";
import { IntelbrasAdapter } from "../intelbras.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("IntelbrasAdapter (Solar Plus API)", () => {
  it("authenticates via POST /login with email + plus header, lists plants, inverters, readings, and daily energy", async () => {
    const seenHeaders: Record<string, string>[] = [];

    const mockFetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        seenHeaders.push((init?.headers ?? {}) as Record<string, string>);

        if (url.endsWith("/login")) {
          return jsonResponse({
            accessToken: {
              accessJWT: "jwt-intelbras-123",
              exp: Math.floor(Date.now() / 1000) + 3600,
            },
          });
        }

        if (url.endsWith("/plants")) {
          return jsonResponse({
            plants: [
              {
                id: 12345,
                name: "Usina Intelbras Videira",
                kwp: 8.8,
                city: "Videira",
              },
            ],
          });
        }

        if (url.includes("/plants/12345/inverters")) {
          return jsonResponse({
            inverters: [
              {
                id: 99,
                sn: "INT-SN-001",
                model: "EGT 8000 PRO",
              },
            ],
          });
        }

        if (url.endsWith("/plants/12345")) {
          return jsonResponse({
            id: 12345,
            name: "Usina Intelbras Videira",
            status: "online",
            pac: 4200,
          });
        }

        if (url.includes("key=pac")) {
          return jsonResponse({
            records: [
              { time: "2026-12-14T14:00:00Z", value: 4250 },
            ],
          });
        }

        if (url.includes("key=energy_today")) {
          return jsonResponse({
            records: [
              { time: "2026-12-14", value: 31.4 },
            ],
          });
        }

        return jsonResponse({ message: "not found" }, 404);
      }
    );

    const adapter = new IntelbrasAdapter({
      credentials: { email: "contato@energiewende.com.br", plus: "plus-secret" },
      fetch: mockFetch,
      minIntervalMs: 0,
      sleep: async () => {},
    });

    const plants = await adapter.listPlants();
    expect(plants).toHaveLength(1);
    expect(plants[0]).toMatchObject({
      providerPlantId: "12345",
      name: "Usina Intelbras Videira",
      kwp: 8.8,
      city: "Videira",
    });

    expect(seenHeaders[0].plus).toBe("plus-secret");
    expect(seenHeaders[1].Authorization).toBe("Bearer jwt-intelbras-123");
    expect(seenHeaders[1].plus).toBe("plus-secret");

    const devices = await adapter.listDevices(plants);
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({
      providerDeviceId: "99",
      serial: "INT-SN-001",
      model: "EGT 8000 PRO",
    });

    const readings = await adapter.fetchReadings(plants);
    expect(readings[0]).toMatchObject({
      providerPlantId: "12345",
      pvW: 4250,
      gridStatus: "on",
      workMode: "normal",
    });

    const daily = await adapter.fetchDailyEnergy(plants, "2026-12-14");
    expect(daily[0]).toMatchObject({
      providerPlantId: "12345",
      day: "2026-12-14",
      generatedKwh: 31.4,
    });
  });
});
