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
