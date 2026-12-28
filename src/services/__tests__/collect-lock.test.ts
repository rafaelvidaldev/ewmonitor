import { describe, it, expect, vi, afterEach } from "vitest";
import type { Pool } from "pg";
import { runCollectorWithLock, DEFAULT_LEASE_TTL_SECONDS } from "../collect-lock.js";
import { runCollector, type CollectSummary } from "../collect.js";
vi.mock("../collect.js", () => ({ runCollector: vi.fn() }));
const summary: CollectSummary = { durationMs: 1, accountsProcessed: 1, accountsSkippedByCadence:0, accountsFailed:0, readingsUpserted:1,inverterReadingsUpserted:0,dailyUpserted:0,alertsOpened:0,alertsResolved:0,errors:[],accountTimings:[] };
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks(); });
function poolMock(acquire = true, renew = true) {
 const query = vi.fn(async (sql: string, args: unknown[]) => ({
   rows: sql.includes("RETURNING owner_id") && (sql.startsWith("INSERT") ? acquire : renew) ? [{owner_id: args[1]}] : [],
 }));
 return { query, db: { query } as unknown as Pool };
}
describe("collector lease", () => {
 it("initial lease covers a five minute CI run", () => expect(DEFAULT_LEASE_TTL_SECONDS).toBeGreaterThan(300));
 it("skips work when another process owns the lease", async () => {
  const {db,query}=poolMock(false);
  await expect(runCollectorWithLock({db,force:false})).resolves.toMatchObject({skippedBecauseRunning:true});
  expect(runCollector).not.toHaveBeenCalled(); expect(query).toHaveBeenCalledTimes(1);
 });
 it("coalesces overlapping callers and renews while long work is running", async () => {
  vi.useFakeTimers();
  const {db,query}=poolMock();
  let finish!: (value:CollectSummary)=>void;
  vi.mocked(runCollector).mockImplementation(() => new Promise((resolve) => {finish=resolve;}));
  const one=runCollectorWithLock({db,force:false}); const two=runCollectorWithLock({db,force:false});
  await vi.advanceTimersByTimeAsync(120_000);
  expect(runCollector).toHaveBeenCalledTimes(1);
  expect(query.mock.calls.filter(([sql])=>sql.startsWith("UPDATE"))).toHaveLength(2);
  finish(summary); await expect(one).resolves.toEqual(summary); await expect(two).resolves.toEqual(summary);
  expect(query.mock.calls.at(-1)?.[0]).toContain("DELETE FROM monitor.collector_leases");
  const callCount=query.mock.calls.length; await vi.advanceTimersByTimeAsync(180_000); expect(query).toHaveBeenCalledTimes(callCount);
 });
 it("releases the lease when collection fails", async () => {
  const {db,query}=poolMock();vi.mocked(runCollector).mockRejectedValue(new Error("broken"));
  await expect(runCollectorWithLock({db,force:false})).rejects.toThrow("broken");
  expect(query.mock.calls.at(-1)?.[0]).toContain("DELETE FROM monitor.collector_leases");
 });
});

it("does not share summary across tenant authorization scopes", async()=>{
  const {db}=poolMock();
  let finish!: (value:CollectSummary)=>void;
  vi.mocked(runCollector).mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  const one=runCollectorWithLock({db,force:false,tenantId:"tenant-a"});
  await expect(runCollectorWithLock({db,force:false,tenantId:"tenant-b"})).resolves.toMatchObject({skippedBecauseRunning:true,accountTimings:[]});
  expect(runCollector).toHaveBeenCalledWith(expect.objectContaining({tenantId:"tenant-a"}));
  finish(summary); await expect(one).resolves.toEqual(summary);
});

it("aborts work on lost heartbeat; does not report success", async()=>{
  vi.useFakeTimers();
  const {db}=poolMock(true,false);
  vi.mocked(runCollector).mockImplementation(({signal})=>new Promise(resolve=>signal?.addEventListener("abort",()=>resolve(summary),{once:true})));
  const task=runCollectorWithLock({db,force:false});
  const rejected=expect(task).rejects.toThrow("lease lost");
  await vi.advanceTimersByTimeAsync(60_000);
  await rejected;
});

it("fences writes in a transaction, and refuses a replacement owner", async()=>{
  const {createFencedPool}=await import("../collect-lock.js");
  const query=vi.fn(async(sql:string)=>({rows:sql.includes("FOR SHARE")?[]:[]}));
  const release=vi.fn(); const db={connect:async()=>({query,release})} as unknown as Pool;
  const fenced=createFencedPool(db,"owner",new AbortController().signal);
  await expect(fenced.query("INSERT INTO x VALUES (1)")).rejects.toThrow("expired");
  expect(query.mock.calls.map(([sql])=>sql)).toEqual(["BEGIN","SET LOCAL statement_timeout = '25s'",expect.stringContaining("FOR SHARE"),"ROLLBACK"]);
  expect(release).toHaveBeenCalledOnce();
});
