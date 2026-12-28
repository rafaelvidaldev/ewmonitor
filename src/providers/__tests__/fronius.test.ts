import { describe, expect, it, vi } from "vitest";
import { FroniusAdapter } from "../fronius.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("FroniusAdapter (Solar.web Query API)", () => {
  it("authenticates with AccessKeyId/AccessKeyValue, lists plants, devices, readings, and daily energy", async () => {
    const seenHeaders: Record<string, string>[] = [];

    const mockFetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        seenHeaders.push((init?.headers ?? {}) as Record<string, string>);

        if (url.includes("/pvsystems?")) {
          return jsonResponse({
            pvSystems: [
              {
                pvSystemId: "pv-uuid-1",
                name: "Usina Fronius Videira",
                peakPower: 10500,
                address: { city: "Videira" },
                timeZone: "America/Sao_Paulo",
              },
            ],
            links: { totalItemsCount: 1 },
          });
        }

        if (url.endsWith("/pvsystems/pv-uuid-1/devices")) {
          return jsonResponse({
            devices: [
              {
                deviceId: "dev-1",
                deviceType: "Inverter",
                deviceName: "Fronius Primo GEN24 8.0 Plus",
                serialNumber: "SN-FR-01",
              },
              {
                deviceId: "dev-2",
                deviceType: "Battery",
                deviceName: "BYD HVS 10.2",
                serialNumber: "SN-BYD-01",
              },
            ],
          });
        }

        if (url.endsWith("/pvsystems/pv-uuid-1/flowdata")) {
          return jsonResponse({
            pvSystemId: "pv-uuid-1",
            status: { isOnline: true, backupMode: false },
            data: {
              logDateTime: "2026-12-10T15:00:00Z",
              channels: [
                { channelName: "PowerPV", unit: "W", value: 4800 },
                { channelName: "PowerLoad", unit: "W", value: 1300 },
                { channelName: "PowerGrid", unit: "W", value: -3500 },
                { channelName: "BattSOC", unit: "%", value: 91 },
              ],
            },
          });
        }

        if (url.includes("/pvsystems/pv-uuid-1/aggrdata")) {
          return jsonResponse({
            pvSystemId: "pv-uuid-1",
            data: [
              {
                logDateTime: "2026-12-10",
                channels: [
                  { channelName: "EnergyProductionTotal", unit: "Wh", value: 32500 },
                  { channelName: "EnergyConsumptionTotal", unit: "Wh", value: 14000 },
                  { channelName: "EnergyFeedIn", unit: "Wh", value: 18500 },
                ],
              },
            ],
          });
        }

        return jsonResponse({ message: "not found" }, 404);
      }
    );

    const adapter = new FroniusAdapter({
      baseUrl: "https://api-mgmt.solarweb.com/",
      credentials: {
        accessKeyId: "FKIA-TEST",
        accessKeyValue: "secret-val",
      },
      fetch: mockFetch,
      minIntervalMs: 0,
      sleep: async () => {},
    });

    const plants = await adapter.listPlants();
    expect(plants).toHaveLength(1);
    expect(plants[0]).toMatchObject({
      providerPlantId: "pv-uuid-1",
      name: "Usina Fronius Videira",
      kwp: 10.5,
      city: "Videira",
    });

    expect(seenHeaders[0].AccessKeyId).toBe("FKIA-TEST");
    expect(seenHeaders[0].AccessKeyValue).toBe("secret-val");

    const devices = await adapter.listDevices(plants);
    expect(devices).toHaveLength(2);
    expect(devices[0].kind).toBe("inverter");
    expect(devices[1].kind).toBe("battery");

    const onReading = vi.fn();
    const readings = await adapter.fetchReadings(plants, onReading);
    expect(onReading).toHaveBeenCalledTimes(1);
    expect(onReading).toHaveBeenCalledWith(readings[0]);
    expect(readings[0]).toMatchObject({
      providerPlantId: "pv-uuid-1",
      pvW: 4800,
      loadW: 1300,
      gridW: -3500,
      batterySoc: 91,
      gridStatus: "on",
      workMode: "normal",
    });

    const daily = await adapter.fetchDailyEnergy(plants, "2026-12-10");
    expect(daily[0]).toMatchObject({
      providerPlantId: "pv-uuid-1",
      day: "2026-12-10",
      generatedKwh: 32.5,
      consumedKwh: 14,
      exportedKwh: 18.5,
    });
  });

  it("supports optional /iam/jwt login and refreshes JWT on 401", async () => {
    let jwtCalls = 0;
    let pvCalls = 0;

    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/iam/jwt")) {
        jwtCalls += 1;
        return jsonResponse({ jwtToken: `jwt-${jwtCalls}` });
      }
      pvCalls += 1;
      if (pvCalls === 1) {
        return jsonResponse({ message: "expired" }, 401);
      }
      return jsonResponse({ pvSystems: [], links: { totalItemsCount: 0 } });
    });

    const adapter = new FroniusAdapter({
      credentials: {
        accessKeyId: "FKIA-1",
        accessKeyValue: "VAL-1",
        userId: "user@energiewende.com.br",
        password: "secret",
      },
      fetch: mockFetch,
      minIntervalMs: 0,
      sleep: async () => {},
    });

    const plants = await adapter.listPlants();
    expect(plants).toEqual([]);
    expect(jwtCalls).toBe(2);
    expect(pvCalls).toBe(2);
  });

  it("maps Fronius SWQAPI histdata channels to per-inverter MPPT readings", async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/devices/dev-inv-1/histdata")) {
        return jsonResponse({
          pvSystemId: "pv-uuid-1",
          deviceId: "dev-inv-1",
          data: [
            {
              logDateTime: "2026-12-10T15:00:00Z",
              logDuration: 300,
              channels: [
                { channelName: "VoltageDC1", unit: "V", value: 580.2 },
                { channelName: "CurrentDC1", unit: "A", value: 6.5 },
                { channelName: "VoltageDC2", unit: "V", value: 575.0 },
                { channelName: "CurrentDC2", unit: "A", value: 6.4 },
                { channelName: "EnergyExported", unit: "Wh", value: 600 },
                { channelName: "VoltageA", unit: "V", value: 224.5 },
              ],
            },
          ],
        });
      }
      return jsonResponse({ message: "not found" }, 404);
    });

    const adapter = new FroniusAdapter({
      credentials: {
        accessKeyId: "FKIA-1",
        accessKeyValue: "VAL-1",
      },
      fetch: mockFetch,
      minIntervalMs: 0,
      sleep: async () => {},
    });

    const readings = await adapter.fetchInverterReadings([
      { providerPlantId: "pv-uuid-1", providerDeviceId: "dev-inv-1" },
    ]);
    expect(readings).toHaveLength(1);
    expect(readings[0].acPowerW).toBeCloseTo(7200, 0);
    expect(readings[0].gridVoltageV).toBeCloseTo(224.5, 1);
    expect(readings[0].mppts).toHaveLength(2);
    expect(readings[0].mppts[0]).toMatchObject({
      index: 1,
      voltageV: 580.2,
      currentA: 6.5,
    });
    expect(readings[0].mppts[1]).toMatchObject({
      index: 2,
      voltageV: 575,
      currentA: 6.4,
    });
  });

  it("isolates single-plant HTTP 500 errors and throws only if all plants fail", async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/pvsystems/bad-plant/flowdata")) {
        return jsonResponse({ message: "upstream fault" }, 500);
      }
      if (url.includes("/pvsystems/good-plant/flowdata")) {
        return jsonResponse({
          pvSystemId: "good-plant",
          status: { isOnline: true, backupMode: false },
          data: {
            logDateTime: "2026-12-10T15:00:00Z",
            channels: [{ channelName: "PowerPV", unit: "W", value: 2100 }],
          },
        });
      }
      return jsonResponse({ message: "not found" }, 404);
    });

    const adapter = new FroniusAdapter({
      credentials: { accessKeyId: "FKIA-1", accessKeyValue: "VAL-1" },
      fetch: mockFetch,
      minIntervalMs: 0,
      maxRetries: 1,
      baseBackoffMs: 1,
      sleep: async () => {},
    });

    const partial = await adapter.fetchReadings([
      {
        providerPlantId: "bad-plant",
        name: "Bad",
        kind: "on_grid",
        hasBattery: false,
        city: null,
        timezone: "America/Sao_Paulo",
      },
      {
        providerPlantId: "good-plant",
        name: "Good",
        kind: "on_grid",
        hasBattery: false,
        city: null,
        timezone: "America/Sao_Paulo",
      },
    ]);
    expect(partial).toHaveLength(1);
    expect(partial[0].providerPlantId).toBe("good-plant");
    expect(partial[0].pvW).toBe(2100);

    await expect(
      adapter.fetchReadings([
        {
          providerPlantId: "bad-plant",
          name: "Bad",
          kind: "on_grid",
          hasBattery: false,
          city: null,
          timezone: "America/Sao_Paulo",
        },
      ])
    ).rejects.toThrow();
  });
});

describe("Fronius mapper — real fixtures (fixtures/fronius/*.json)", () => {
  it.todo("maps fixtures/fronius/normal.json to gridStatus='on', workMode='normal'");
  it.todo("maps fixtures/fronius/backup.json (GEN24 Plus off-grid) to gridStatus='off', workMode='backup'");
  it.todo("maps fixtures/fronius/offline.json to workMode='offline'");
  it.todo("maps fixtures/fronius/daily.json to NormalizedDailyEnergy");
});
