import { describe, expect, it, vi } from "vitest";
import { HuaweiAdapter } from "../huawei.js";

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {}
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });
}

describe("HuaweiAdapter (protocol, session reuse, relogin & rate-limit)", () => {
  it("reuses a single xsrf-token session across listPlants and fetchReadings", async () => {
    const calls: string[] = [];
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);

      if (url.endsWith("/thirdData/login")) {
        return jsonResponse(
          { success: true, failCode: 0 },
          { headers: { "xsrf-token": "tok-1" } }
        );
      }
      if (url.endsWith("/thirdData/stations")) {
        return jsonResponse({
          success: true,
          failCode: 0,
          data: {
            pageCount: 1,
            list: [
              {
                plantCode: "NE=123",
                plantName: "Usina Teste",
                capacity: 6.6,
              },
            ],
          },
        });
      }
      if (url.endsWith("/thirdData/getStationRealKpi")) {
        return jsonResponse({
          success: true,
          failCode: 0,
          data: [
            {
              stationCode: "NE=123",
              dataItemMap: { real_health_state: 3, day_power: 18.5 },
            },
          ],
        });
      }
      return jsonResponse({ success: false }, { status: 404 });
    });

    const adapter = new HuaweiAdapter({
      baseUrl: "https://la5.fusionsolar.huawei.com",
      credentials: { userName: "nb_user", systemCode: "nb_secret" },
      fetch: mockFetch,
      minIntervalMs: 0,
      sleep: async () => {},
      now: () => new Date("2026-12-10T12:00:00Z"),
    });

    const plants = await adapter.listPlants();
    const readings = await adapter.fetchReadings(plants);

    expect(calls.filter((u) => u.endsWith("/login"))).toHaveLength(1);
    expect(plants).toHaveLength(1);
    expect(plants[0].providerPlantId).toBe("NE=123");
    expect(plants[0].raw).toBeDefined();

    expect(readings).toHaveLength(1);
    expect(readings[0].providerPlantId).toBe("NE=123");
    expect(readings[0].workMode).toBe("normal");
    expect(readings[0].raw).toBeDefined();
  });

  it("re-authenticates once when failCode 305 (USER_MUST_RELOGIN) is returned", async () => {
    let loginCount = 0;
    let stationCalls = 0;

    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/thirdData/login")) {
        loginCount += 1;
        return jsonResponse(
          { success: true, failCode: 0 },
          { headers: { "xsrf-token": `tok-${loginCount}` } }
        );
      }
      if (url.endsWith("/thirdData/stations")) {
        stationCalls += 1;
        if (stationCalls === 1) {
          return jsonResponse({ success: false, failCode: 305 });
        }
        return jsonResponse({
          success: true,
          failCode: 0,
          data: { pageCount: 1, list: [] },
        });
      }
      return jsonResponse({ success: false }, { status: 404 });
    });

    const adapter = new HuaweiAdapter({
      baseUrl: "https://la5.fusionsolar.huawei.com/thirdData/",
      credentials: { userName: "nb_user", systemCode: "nb_secret" },
      fetch: mockFetch,
      minIntervalMs: 0,
      sleep: async () => {},
    });

    const plants = await adapter.listPlants();
    expect(plants).toEqual([]);
    expect(loginCount).toBe(2);
    expect(stationCalls).toBe(2);
  });

  it("applies exponential backoff when failCode 407 (rate limit) is returned", async () => {
    const delays: number[] = [];
    let attempts = 0;

    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/thirdData/login")) {
        return jsonResponse(
          { success: true, failCode: 0 },
          { headers: { "xsrf-token": "tok-1" } }
        );
      }
      attempts += 1;
      if (attempts < 3) {
        return jsonResponse({ success: false, failCode: 407 });
      }
      return jsonResponse({
        success: true,
        failCode: 0,
        data: { pageCount: 1, list: [] },
      });
    });

    const adapter = new HuaweiAdapter({
      baseUrl: "https://la5.fusionsolar.huawei.com",
      credentials: { userName: "nb_user", systemCode: "nb_secret" },
      fetch: mockFetch,
      minIntervalMs: 0,
      baseBackoffMs: 100,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });

    await adapter.listPlants();
    expect(attempts).toBe(3);
    expect(delays).toEqual([100, 200]);
  });
});

describe("Huawei mapper — real fixtures (fixtures/huawei/*.json)", () => {
  it.todo("maps fixtures/huawei/normal.json to gridStatus='on', workMode='normal'");
  it.todo("maps fixtures/huawei/backup.json (disjuntor desligado) to gridStatus='off', workMode='backup'");
  it.todo("maps fixtures/huawei/offline.json to workMode='offline'");
  it.todo("maps fixtures/huawei/fault.json to workMode='fault'");
  it.todo("maps fixtures/huawei/daily.json to NormalizedDailyEnergy");
});
