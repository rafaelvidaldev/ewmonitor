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
});

describe("FoxESS mapper — real fixtures (fixtures/foxess/*.json)", () => {
  it.todo("maps fixtures/foxess/normal.json to gridStatus='on', workMode='normal'");
  it.todo("maps fixtures/foxess/backup.json (disjuntor desligado) to gridStatus='off', workMode='backup'");
  it.todo("maps fixtures/foxess/offline.json to workMode='offline'");
  it.todo("maps fixtures/foxess/fault.json to workMode='fault'");
  it.todo("maps fixtures/foxess/daily.json to NormalizedDailyEnergy");
});
