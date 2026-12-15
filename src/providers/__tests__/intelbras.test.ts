import { describe, expect, it, vi } from "vitest";
import { IntelbrasAdapter } from "../intelbras.js";
import {
  extractIntelbrasEnergyTodayFromRaw,
  mapIntelbrasReading,
} from "../intelbras.map.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("IntelbrasAdapter (Solar Plus API v2 + Business Account)", () => {
  it("authenticates via POST /login, elevates to Business Account via /v2/change-session, and lists plants/inverters/readings/daily", async () => {
    const seenHeaders: Record<string, string>[] = [];

    const mockFetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        seenHeaders.push((init?.headers ?? {}) as Record<string, string>);

        if (url.endsWith("/login")) {
          return jsonResponse({
            user: { id: 43733 },
            accessToken: {
              accessJWT: "jwt-user-123",
              exp: Math.floor(Date.now() / 1000) + 3600,
            },
          });
        }

        if (url.endsWith("/v2/users/43733/business-accounts")) {
          return jsonResponse([
            { id: 14823, name: "ELETRO VAN LTDA", code: "28DU" },
          ]);
        }

        if (url.endsWith("/v2/change-session")) {
          return jsonResponse({
            accessToken: {
              accessJWT: "jwt-biz-456",
              exp: Math.floor(Date.now() / 1000) + 3600,
            },
          });
        }

        if (url.includes("/v2/plants?limit=")) {
          return jsonResponse({
            total_rows: 1,
            total_pages: 1,
            rows: [
              {
                id: 29672,
                name: "Itamar Mario Colombelli",
                capacityInstalled: 15.4,
                city: "Rio das Antas",
                online: true,
                status: "NORMAL",
              },
            ],
          });
        }

        if (url.includes("/v2/plants/29672/inverters")) {
          return jsonResponse({
            total_rows: 1,
            rows: [
              {
                id: 66483,
                name: "RGT-M 8K 220V",
                serialNumber: "A2451106202",
                inverterModel: { pnIntelbras: "RGT-M 8K 220V" },
              },
            ],
          });
        }

        if (url.endsWith("/v2/plants/29672")) {
          return jsonResponse({
            id: 29672,
            name: "Itamar Mario Colombelli",
            online: true,
            status: "NORMAL",
          });
        }

        if (url.includes("key=pac")) {
          return jsonResponse({
            data: {
              rows: [{ date: "2026-12-14 09:00", total: 4250 }],
              total: 4250,
            },
            status: 200,
          });
        }

        if (url.includes("key=energy_today")) {
          return jsonResponse({
            data: {
              rows: [{ date: "2026-12-14", total: 31.4 }],
              total: 31.4,
            },
            status: 200,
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
      providerPlantId: "29672",
      name: "Itamar Mario Colombelli",
      kwp: 15.4,
      city: "Rio das Antas",
    });

    // Verify business JWT was used for /v2/plants
    const plantsReqHeaders = seenHeaders[3];
    expect(plantsReqHeaders.Authorization).toBe("Bearer jwt-biz-456");
    expect(plantsReqHeaders.plus).toBe("plus-secret");

    const devices = await adapter.listDevices(plants);
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({
      providerDeviceId: "66483",
      serial: "A2451106202",
      model: "RGT-M 8K 220V",
    });

    const readings = await adapter.fetchReadings(plants);
    expect(readings[0]).toMatchObject({
      providerPlantId: "29672",
      pvW: 4250,
      gridStatus: "on",
      workMode: "normal",
    });

    const daily = await adapter.fetchDailyEnergy(plants, "2026-12-14");
    expect(daily[0]).toMatchObject({
      providerPlantId: "29672",
      day: "2026-12-14",
      generatedKwh: 31.4,
    });
  });

  it("extracts metrics.currentPower and metrics.energyToday when /records returns empty rows", () => {
    const reading = mapIntelbrasReading(
      "30199",
      {
        id: 30199,
        online: true,
        offgrid: false,
        last_record: "2026-12-15T14:22:52-03:00",
        metrics: {
          currentPower: 1284,
          energyToday: 10.45,
          batterySOC: 0,
          load: 0,
          grid: 0,
          battery: 0,
        },
      },
      { data: { rows: [], total: 0 }, status: 200 },
      new Date("2026-12-15T17:23:00Z")
    );

    expect(reading.pvW).toBe(1284);
    expect(reading.gridStatus).toBe("on");
    expect(reading.workMode).toBe("normal");
    expect(reading.batterySoc).toBeNull();
    expect(extractIntelbrasEnergyTodayFromRaw(reading.raw)).toBe(10.45);
  });
});
