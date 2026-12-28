import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { buildFoxEssSignature, FoxEssAdapter } from "../foxess.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("FoxEssAdapter (signature, rate-limit backoff & unit conversion)", () => {
  it("builds MD5 signature using path + CRLF + token + CRLF + timestamp", () => {
    const path = "/op/v0/device/list";
    const token = "my-api-key";
    const ts = "1710000000000";

    const expected = crypto
      .createHash("md5")
      .update(`${path}\r\n${token}\r\n${ts}`, "utf8")
      .digest("hex");

    expect(buildFoxEssSignature(path, token, ts)).toBe(expected);
  });

  it("sends required FoxCloud headers, converts kW to W, and preserves raw", async () => {
    const fixedNow = new Date("2026-12-10T15:00:00Z");
    const seenHeaders: Record<string, string>[] = [];

    const mockFetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        seenHeaders.push((init?.headers ?? {}) as Record<string, string>);

        if (url.endsWith("/op/v0/device/list")) {
          return jsonResponse({
            errno: 0,
            result: {
              total: 1,
              data: [
                {
                  deviceSN: "FOX-SN-001",
                  stationID: "ST-1",
                  stationName: "Casa Fox",
                  hasBattery: true,
                  status: 1,
                },
              ],
            },
          });
        }

        if (url.endsWith("/op/v0/device/real/query")) {
          return jsonResponse({
            errno: 0,
            result: [
              {
                deviceSN: "FOX-SN-001",
                time: "2026-12-10T15:00:00Z",
                datas: [
                  { variable: "pvPower", value: 3.5, unit: "kW" },
                  { variable: "loadsPower", value: 1.2, unit: "kW" },
                  { variable: "gridConsumptionPower", value: 0, unit: "kW" },
                  { variable: "feedinPower", value: 2.3, unit: "kW" },
                  { variable: "SoC", value: 82, unit: "%" },
                  { variable: "RVolt", value: 221.5, unit: "V" },
                  { variable: "runningState", value: "on-grid" },
                ],
              },
            ],
          });
        }

        if (url.endsWith("/op/v0/device/report/query")) {
          return jsonResponse({
            errno: 0,
            result: [
              { variable: "generation", values: [1.5, 2.5, 3.0] },
              { variable: "loads", values: [1.0, 1.0] },
              { variable: "feedin", values: [2.0, 2.5] },
              { variable: "gridConsumption", values: [0.5] },
            ],
          });
        }

        return jsonResponse({ errno: 404 }, 404);
      }
    );

    const adapter = new FoxEssAdapter({
      credentials: { apiKey: "fox-secret-key" },
      fetch: mockFetch,
      minIntervalMs: 0,
      sleep: async () => {},
      now: () => fixedNow,
    });

    const plants = await adapter.listPlants();
    expect(plants).toHaveLength(1);
    expect(plants[0]).toMatchObject({
      providerPlantId: "FOX-SN-001",
      name: "Casa Fox",
      kind: "hybrid",
      hasBattery: true,
    });

    expect(seenHeaders[0].token).toBe("fox-secret-key");
    expect(seenHeaders[0].timestamp).toBe(String(fixedNow.getTime()));
    expect(seenHeaders[0].signature).toBe(
      buildFoxEssSignature(
        "/op/v0/device/list",
        "fox-secret-key",
        String(fixedNow.getTime())
      )
    );

    const readings = await adapter.fetchReadings(plants);
    expect(readings).toHaveLength(1);
    expect(readings[0]).toMatchObject({
      providerPlantId: "FOX-SN-001",
      pvW: 3500,
      loadW: 1200,
      gridW: -2300,
      batterySoc: 82,
      gridVoltageV: 221.5,
      gridStatus: "on",
      workMode: "normal",
    });
    expect(readings[0].raw).toBeDefined();

    const daily = await adapter.fetchDailyEnergy(plants, "2026-12-10");
    expect(daily).toHaveLength(1);
    expect(daily[0]).toMatchObject({
      providerPlantId: "FOX-SN-001",
      day: "2026-12-10",
      generatedKwh: 7,
      consumedKwh: 2,
      exportedKwh: 4.5,
      importedKwh: 0.5,
    });
  });

  it("rejects HTTP 200 with invalid or missing result instead of reporting success", async () => {
    for (const response of [new Response("<html>erro</html>"), jsonResponse({}), jsonResponse({ errno: 0 })]) {
      const adapter = new FoxEssAdapter({ credentials: { apiKey: "test-key" }, fetch: async () => response, maxRetries: 0 });
      await expect(adapter.testConnection()).rejects.toThrow(/resposta sem confirmação/);
    }
  });

  it("does not attribute incorrect devices or empty measurements to a plant", async () => {
    const plant = { providerPlantId: "FOX-1", name: "Test" };
    for (const first of [
      { deviceSN: "FOX-2", time: "2026-12-10T15:00:00Z", datas: [{ variable: "pvPower", value: 0, unit: "kW" }] },
      { deviceSN: "FOX-1", time: "2026-12-10T15:00:00Z", datas: [] },
    ]) {
      const adapter = new FoxEssAdapter({ credentials: { apiKey: "test-key" }, fetch: async () => jsonResponse({ errno: 0, result: [first] }), maxRetries: 0 });
      await expect(adapter.fetchReadings([plant])).rejects.toThrow();
    }
  });

  it("preserves honest reception time when the manufacturer provides no reliable measurement timestamp", async () => {
    const now = new Date("2026-12-28T14:30:00Z");
    for (const time of [undefined, "invalid", "2026-12-28T14:25:00Z"]) {
      const adapter = new FoxEssAdapter({ credentials: { apiKey: "test-key" }, now: () => now, fetch: async () => jsonResponse({ errno: 0, result: [{ time, deviceSN: "FOX-1", datas: [{ variable: "pvPower", value: 0, unit: "kW" }] }] }), maxRetries: 0 });
      const [reading] = await adapter.fetchReadings([{ providerPlantId: "FOX-1", name: "Test" }]);
      expect(reading.pvW).toBe(0);
      expect(reading.ts.toISOString()).toBe(time === "2026-12-28T14:25:00Z" ? new Date(time).toISOString() : now.toISOString());
      expect(reading.raw).toMatchObject({ _ew_timestamp_source: time === "2026-12-28T14:25:00Z" ? "measurement" : "received", _ew_received_at: now.toISOString() });
    }
  });

  it("backs off and retries on errno 40400 (rate limit)", async () => {
    const delays: number[] = [];
    let attempts = 0;

    const mockFetch = vi.fn(async () => {
      attempts += 1;
      if (attempts < 3) {
        return jsonResponse({ errno: 40400, msg: "too frequent" });
      }
      return jsonResponse({ errno: 0, result: { total: 0, data: [] } });
    });

    const adapter = new FoxEssAdapter({
      credentials: { apiKey: "fox-key" },
      fetch: mockFetch,
      minIntervalMs: 0,
      baseBackoffMs: 150,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });

    const plants = await adapter.listPlants();
    expect(plants).toEqual([]);
    expect(attempts).toBe(3);
    expect(delays).toEqual([150, 300]);
  });

  it("maps Fox ESS per-inverter MPPT telemetry (pv1..pvN, AC power, temperature)", async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/op/v0/device/real/query")) {
        return jsonResponse({
          errno: 0,
          result: [
            {
              deviceSN: "FOX-SN-001",
              time: "2026-12-10T15:00:00Z",
              datas: [
                { variable: "pvPower", value: 4.8, unit: "kW" },
                { variable: "generationPower", value: 4.65, unit: "kW" },
                { variable: "invTemperation", value: 43.2, unit: "℃" },
                { variable: "RVolt", value: 222.0, unit: "V" },
                { variable: "pv1Volt", value: 540, unit: "V" },
                { variable: "pv1Current", value: 4.5, unit: "A" },
                { variable: "pv1Power", value: 2.43, unit: "kW" },
                { variable: "pv2Volt", value: 535, unit: "V" },
                { variable: "pv2Current", value: 4.4, unit: "A" },
                { variable: "pv2Power", value: 2.354, unit: "kW" },
              ],
            },
          ],
        });
      }
      return jsonResponse({ errno: 404 }, 404);
    });

    const adapter = new FoxEssAdapter({
      credentials: { apiKey: "fox-key" },
      fetch: mockFetch,
      minIntervalMs: 0,
      sleep: async () => {},
    });

    const invReadings = await adapter.fetchInverterReadings([
      { providerPlantId: "FOX-SN-001", providerDeviceId: "FOX-SN-001" },
    ]);
    expect(invReadings).toHaveLength(1);
    expect(invReadings[0]).toMatchObject({
      providerPlantId: "FOX-SN-001",
      providerDeviceId: "FOX-SN-001",
      acPowerW: 4650,
      dcPowerW: 4784,
      temperatureC: 43.2,
      gridVoltageV: 222,
    });
    expect(invReadings[0].mppts).toEqual([
      { index: 1, voltageV: 540, currentA: 4.5, powerW: 2430 },
      { index: 2, voltageV: 535, currentA: 4.4, powerW: 2354 },
    ]);
  });

  it("isolates single-plant failures in fetchReadings and throws only if all plants fail", async () => {
    const mockFetch = vi.fn(
      async (_input: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { sn?: string };
        if (body.sn === "BAD-SN") {
          return jsonResponse({ errno: 40001, msg: "device error" }, 500);
        }
        return jsonResponse({
          errno: 0,
          result: [
            {
              deviceSN: "GOOD-SN",
              time: "2026-12-10T15:00:00Z",
              datas: [{ variable: "pvPower", value: 1.8, unit: "kW" }],
            },
          ],
        });
      }
    );

    const adapter = new FoxEssAdapter({
      credentials: { apiKey: "fox-key" },
      fetch: mockFetch,
      minIntervalMs: 0,
      maxRetries: 1,
      baseBackoffMs: 1,
      sleep: async () => {},
    });

    const partial = await adapter.fetchReadings([
      {
        providerPlantId: "BAD-SN",
        name: "Bad",
        kind: "on_grid",
        hasBattery: false,
        city: null,
        timezone: "America/Sao_Paulo",
      },
      {
        providerPlantId: "GOOD-SN",
        name: "Good",
        kind: "on_grid",
        hasBattery: false,
        city: null,
        timezone: "America/Sao_Paulo",
      },
    ]);
    expect(partial).toHaveLength(1);
    expect(partial[0].providerPlantId).toBe("GOOD-SN");
    expect(partial[0].pvW).toBe(1800);

    await expect(
      adapter.fetchReadings([
        {
          providerPlantId: "BAD-SN",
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

describe("FoxESS mapper — real fixtures (fixtures/foxess/*.json)", () => {
  it.todo("maps fixtures/foxess/normal.json to gridStatus='on', workMode='normal'");
  it.todo("maps fixtures/foxess/backup.json (disjuntor desligado) to gridStatus='off', workMode='backup'");
  it.todo("maps fixtures/foxess/offline.json to workMode='offline'");
  it.todo("maps fixtures/foxess/fault.json to workMode='fault'");
  it.todo("maps fixtures/foxess/daily.json to NormalizedDailyEnergy");
});
