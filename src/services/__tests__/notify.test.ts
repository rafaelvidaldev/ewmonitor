import { describe, expect, it, vi } from "vitest";
import {
  dispatchAlertNotifications,
  isInQuietHours,
  shouldSendPushToUser,
} from "../notify.js";

describe("notify — quiet hours & severity override", () => {
  it("detects overnight quiet window (22:00 -> 07:00) in America/Sao_Paulo", () => {
    const lateNight = new Date("2026-12-10T23:30:00-03:00");
    const midday = new Date("2026-12-10T12:00:00-03:00");

    expect(isInQuietHours(lateNight, "America/Sao_Paulo", "22:00", "07:00")).toBe(
      true
    );
    expect(isInQuietHours(midday, "America/Sao_Paulo", "22:00", "07:00")).toBe(
      false
    );
  });

  it("bypasses quiet hours for alta severity but respects it for media", () => {
    const lateNight = new Date("2026-12-10T23:30:00-03:00");
    const setting = {
      user_id: "u1",
      type: "grid_outage",
      enabled: true,
      quiet_start: "22:00:00",
      quiet_end: "07:00:00",
    };

    expect(
      shouldSendPushToUser({
        severity: "alta",
        setting,
        now: lateNight,
        timeZone: "America/Sao_Paulo",
      }).allowed
    ).toBe(true);

    expect(
      shouldSendPushToUser({
        severity: "media",
        setting,
        now: lateNight,
        timeZone: "America/Sao_Paulo",
      })
    ).toEqual({ allowed: false, reason: "quiet_hours" });
  });

  it("dispatches Expo Push and removes DeviceNotRegistered invalid tokens", async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const fakeDb = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes("FROM monitor.tenants")) {
          return { rows: [{ generation_enabled: true, notifications_enabled: true }] };
        }
        if (sql.includes("FROM monitor.members")) {
          return { rows: [{ user_id: "team-1" }] };
        }
        if (sql.includes("FROM monitor.plant_customers")) {
          return { rows: [{ user_id: "cust-1" }] };
        }
        if (sql.includes("FROM monitor.push_tokens")) {
          return {
            rows: [
              {
                user_id: "cust-1",
                expo_token: "ExponentPushToken[VALID]",
                platform: "android",
              },
              {
                user_id: "team-1",
                expo_token: "ExponentPushToken[EXPIRED]",
                platform: "ios",
              },
            ],
          };
        }
        if (sql.includes("FROM monitor.alert_settings")) {
          return { rows: [] };
        }
        return { rows: [] };
      }),
    };

    const mockFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          data: [
            { status: "ok", id: "ticket-1" },
            {
              status: "error",
              message: "Not registered",
              details: { error: "DeviceNotRegistered" },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });

    const res = await dispatchAlertNotifications({
      db: fakeDb as never,
      alertId: "alert-1",
      tenantId: "tenant-1",
      plantId: "plant-1",
      plantName: "Casa do João",
      action: {
        kind: "open",
        type: "grid_outage",
        severity: "alta",
        plantId: "plant-1",
        notifyAudience: "customer_and_team",
        data: { batterySoc: 78 },
      },
      severity: "alta",
      fetchImpl: mockFetch,
    });

    expect(res.sent).toBe(1);
    expect(res.failed).toBe(1);
    expect(res.removedInvalidTokens).toEqual(["ExponentPushToken[EXPIRED]"]);
    expect(
      queries.some((q) => q.sql.includes("DELETE FROM monitor.push_tokens"))
    ).toBe(true);
  });
});

describe("notify — tenant alert mode & recipient isolation", () => {
  const base = {
    alertId: "alert-1", tenantId: "tenant-1", plantId: "plant-1",
    plantName: "Private plant", severity: "alta" as const,
    action: {kind:"open" as const, type:"grid_outage" as const, severity:"alta" as const,
      plantId:"plant-1", notifyAudience:"customer_and_team" as const, data:{}},
  };
  it("does not notify (or enumerate recipients) in shadow, paused, or mismatching tenant/plant cases", async () => {
    for (const rows of [[{generation_enabled:true, notifications_enabled:false}], [{generation_enabled:false, notifications_enabled:false}], []]) {
      const fakeDb = {query:vi.fn(async () => ({rows}))};
      const fetch = vi.fn<typeof globalThis.fetch>();
      const result = await dispatchAlertNotifications({...base, db:fakeDb as never, fetchImpl:fetch});
      expect(result.sent).toBe(0);
      expect(fakeDb.query).toHaveBeenCalledTimes(1);
      expect(fetch).not.toHaveBeenCalled();
    }
  });
  it("rechecks mode before dispatch and never sends subsequent notification after shadow is enabled", async () => {
    let policyReads = 0;
    const queries:string[] = [];
    const fakeDb = {query:vi.fn(async (sql:string) => {
      queries.push(sql);
      if (sql.includes("FROM monitor.tenants")) return {rows:[{generation_enabled:true, notifications_enabled:++policyReads === 1}]};
      if (sql.includes("FROM monitor.members")) return {rows:[{user_id:"team-1"}]};
      if (sql.includes("FROM monitor.plant_customers")) return {rows:[{user_id:"cust-1"}]};
      if (sql.includes("FROM monitor.push_tokens")) return {rows:[{user_id:"cust-1",expo_token:"ExponentPushToken[VALID]",platform:"ios"}]};
      return {rows:[]};
    })};
    const fetch = vi.fn<typeof globalThis.fetch>();
    const result = await dispatchAlertNotifications({...base,db:fakeDb as never,fetchImpl:fetch});
    expect(result.sent).toBe(0);
    expect(result.skipped).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
    expect(queries.find(sql=>sql.includes("FROM monitor.plant_customers"))).toContain("p.tenant_id = $2");
    expect(queries.find(sql=>sql.includes("FROM monitor.plant_customers"))).toContain("m.tenant_id = p.tenant_id");
    expect(queries.find(sql=>sql.includes("FROM monitor.push_tokens"))).toContain("NOT EXISTS");
    expect(queries.find(sql=>sql.includes("FROM monitor.push_tokens"))).toContain("newer.expo_token = pt.expo_token");
  });
  it("suppresses unsolicited recovery of an incident whose opening was muted", async () => {
    const fakeDb = {query:vi.fn(async (sql:string) => {
      if (sql.includes("FROM monitor.tenants")) return {rows:[{generation_enabled:true, notifications_enabled:true}]};
      if (sql.includes("FROM monitor.members")) return {rows:[{user_id:"team-1"}]};
      if (sql.includes("FROM monitor.plant_customers")) return {rows:[{user_id:"cust-1"}]};
      return {rows:[]}; // no previously delivered opening
    })};
    const fetch = vi.fn<typeof globalThis.fetch>();
    const result = await dispatchAlertNotifications({...base, db:fakeDb as never, fetchImpl:fetch,
      action:{kind:"resolve",type:"grid_outage",notifyRecovery:true,notifyAudience:"customer_and_team",data:{}}});
    expect(result.sent).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
    expect(fakeDb.query.mock.calls.some(([sql])=>sql.includes("FROM monitor.notifications"))).toBe(true);
    expect(fakeDb.query.mock.calls.some(([sql])=>sql.includes("FROM monitor.push_tokens"))).toBe(false);
  });
});
