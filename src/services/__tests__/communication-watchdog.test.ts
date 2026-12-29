import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { runCommunicationWatchdog } from "../collect.js";
import { dispatchAlertNotifications } from "../notify.js";
import { resolveAlertDeliveryPolicy } from "../../domain/alerts/policy.js";

vi.mock("../notify.js", () => ({ dispatchAlertNotifications: vi.fn(async () => ({ sent: 0 })) }));
const now = new Date("2026-12-29T11:00:00Z"); // 08:00 BRT
const tenantId = "tenant-a";
function plant(id: string, patch: Record<string,unknown> = {}) {
  return { id, tenant_id: tenantId, provider_account_id: "account", provider_plant_id: id,
    name: "Fixture", kind: "on_grid", has_battery: false, city: null, timezone: "America/Sao_Paulo",
    created_at: new Date("2026-12-01T12:00:00Z"), ts: new Date(now.getTime()-60_000),
    pv_w: "0", load_w: null, grid_w: null, battery_w: null, battery_soc: null, grid_voltage_v: null,
    grid_status: "unknown", work_mode: "unknown", raw: {_ew_timestamp_source: "received"}, ...patch };
}
function fakeDb(plants: ReturnType<typeof plant>[], open: unknown[] = [], conflicts: Set<string> = new Set()) {
  const query = vi.fn(async (sql: string, values: unknown[]) => {
    expect(values[0]).toBe(tenantId);
    if (sql.includes("FROM monitor.plants p LEFT JOIN LATERAL")) {
      expect(sql).toContain("r.pv_w,r.load_w,r.grid_w");
      expect(sql).toContain("ts <= COALESCE");
      expect(values[1]).toBe(now.toISOString());
      return {rows: plants};
    }
    if (sql.startsWith("SELECT") && sql.includes("FROM monitor.alerts")) return {rows: open};
    if (sql.includes("INSERT INTO monitor.alerts")) {
      expect(sql).toContain("p.tenant_id=$1");
      expect(sql).toContain("ON CONFLICT DO NOTHING");
      return {rows: (JSON.parse(String(values[1])) as {plant_id:string}[]).filter(p=>!conflicts.has(p.plant_id))
        .map(p=>({id:"alert-"+p.plant_id,plant_id:p.plant_id}))};
    }
    if (sql.includes("UPDATE monitor.alerts")) {
      expect(sql).toContain("tenant_id=$1");
      expect(sql).toContain("type='no_communication'");
      return {rows: (values[2] as string[]).filter(id=>!conflicts.has(id)).map(id=>({id,plant_id:id.replace("alert-","")}))};
    }
    throw new Error("Unexpected query");
  });
  return {db:{query} as unknown as Pool,query};
}
async function run(db: Pool, settings: Parameters<typeof resolveAlertDeliveryPolicy>[0] = {notificationsEnabled:false}) {
  const summary={alertsOpened:0,alertsResolved:0};
  await runCommunicationWatchdog({db,tenantId,now,policy:resolveAlertDeliveryPolicy(settings),params:{},summary});
  return summary;
}

describe("communication watchdog", () => {
  beforeEach(()=>vi.clearAllMocks());
  it("does not create false silence incidents for 163 recent numeric readings with unknown status, including real zero and reception time", async()=>{
    const rows=Array.from({length:163},(_,i)=>plant("p"+i,{pv_w:i%2 ? "0" : "423.7"}));
    const {db,query}=fakeDb(rows);
    expect(await run(db)).toEqual({alertsOpened:0,alertsResolved:0});
    expect(query).toHaveBeenCalledTimes(2);
    expect(dispatchAlertNotifications).not.toHaveBeenCalled();
  });
  it("persists 126 stale communication incidents in one scoped batch, counting database returns only",async()=>{
    const rows=Array.from({length:126},(_,i)=>plant("p"+i,{ts:new Date(now.getTime()-60*60_000)}));
    const {db,query}=fakeDb(rows,[],new Set(["p0"]));
    expect(await run(db)).toEqual({alertsOpened:125,alertsResolved:0});
    expect(query).toHaveBeenCalledTimes(3);
    const payload=JSON.parse(String(query.mock.calls[2][1][1]));
    expect(payload).toHaveLength(126);
    expect(payload[0].data).toEqual({lastReadingAt:rows[0].ts.toISOString(),silenceMinutes:60});
    expect(dispatchAlertNotifications).not.toHaveBeenCalled();
  });
  it("does not treat an empty vendor response as valid numeric evidence",async()=>{
    const {db}=fakeDb([plant("empty",{pv_w:null})]);
    expect(await run(db)).toEqual({alertsOpened:1,alertsResolved:0});
  });
  it("keeps received-only records distinct from measured recovery and skips unreturned transitions",async()=>{
    const rows=[plant("measured",{raw:{_ew_timestamp_source:"measurement"}}),
      plant("received"),plant("conflict",{raw:{_ew_timestamp_source:"measurement"}})];
    const open=rows.map(p=>({id:"alert-"+p.id,plant_id:p.id,severity:"media",status:"aberto",opened_at:new Date(now.getTime()-3600000),data:{}}));
    const {db,query}=fakeDb(rows,open,new Set(["alert-conflict"]));
    expect(await run(db,{})).toEqual({alertsOpened:0,alertsResolved:1});
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[2][1][2]).toEqual(["alert-measured","alert-conflict"]);
    expect(dispatchAlertNotifications).toHaveBeenCalledTimes(1);
    expect(dispatchAlertNotifications).toHaveBeenCalledWith(expect.objectContaining({alertId:"alert-measured",tenantId,plantId:"measured"}));
  });
  it("isolates a notification error and continues with other persisted incidents", async()=>{
    const rows=[plant("p1",{ts:new Date(now.getTime()-3600000)}),plant("p2",{ts:new Date(now.getTime()-3600000)})];
    const {db}=fakeDb(rows);
    vi.mocked(dispatchAlertNotifications).mockRejectedValueOnce(new Error("delivery unavailable"));
    expect(await run(db,{})).toEqual({alertsOpened:2,alertsResolved:0,watchdogNotificationFailures:1});
    expect(dispatchAlertNotifications).toHaveBeenCalledTimes(2);
  });
  it("does not read or mutate when generation is paused",async()=>{
    const {db,query}=fakeDb([plant("p")]);
    expect(await run(db,{generationEnabled:false})).toEqual({alertsOpened:0,alertsResolved:0});
    expect(query).not.toHaveBeenCalled();
  });
});
