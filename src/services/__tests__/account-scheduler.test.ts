import { describe,it,expect,vi } from "vitest";
import { eligibleAccounts, runAccountScheduler, retryDelayMs, type ScheduledAccount } from "../account-scheduler.js";
import type { CollectSummary } from "../collect.js";
const summary:CollectSummary={durationMs:1,accountsProcessed:1,accountsSkippedByCadence:0,accountsFailed:0,readingsUpserted:1,inverterReadingsUpserted:0,dailyUpserted:0,alertsOpened:0,alertsResolved:0,errors:[],accountTimings:[]};
const acct=(id:string):ScheduledAccount=>({id,provider:"foxess",plantCount:2,status:"ok",lastAttempt:null,lastOk:null});
describe("independent account scheduling",()=>{
  it("excludes active/limited/backed-off accounts and gives oldest eligible account priority",()=>{
    const now=new Date("2026-12-28T12:00:00Z");
    expect(eligibleAccounts({accounts:[acct("c"),{...acct("b"),lastAttempt:new Date(now.getTime()-600000)},{...acct("lim"),status:"limite",lastAttempt:now},acct("active"),acct("back")],active:new Set(["active"]),retry:new Map([["back",{failures:1,eligibleAfter:now.getTime()+10000}]]),slots:2,now}).map(a=>a.id)).toEqual(["c","b"]);
  });
  it("uses bounded jittered per-account backoff",()=>{
    expect(retryDelayMs(1,()=>0.5)).toBe(30000);
    expect(retryDelayMs(100,()=>1)).toBeLessThanOrEqual(15*60_000);
  });
  it("runs watchdog and another due account while a slow account is still active", async()=>{
    const controller=new AbortController();
    let finish!:()=>void;
    let releaseSlow!:()=>void;
    const started=new Promise<void>(resolve=>{finish=resolve;});
    const slow=new Promise<void>(resolve=>{releaseSlow=resolve;});
    const watchdog=vi.fn(async()=>{});
    let cycle=0;
    const collect=vi.fn(async(a:ScheduledAccount)=>{
      if(a.id==="a") await slow;
      if(a.id==="b") finish();
      return summary;
    });
    const run=runAccountScheduler({signal:controller.signal,intervalMs:10,concurrency:2,
      listAccounts:async()=>++cycle<=1?[acct("a")]:[acct("a"),acct("b")],collect,watchdog});
    await started;
    expect(collect.mock.calls.map(([a])=>a.id)).toEqual(["a","b"]);
    expect(watchdog.mock.calls.length).toBeGreaterThanOrEqual(2);
    controller.abort();releaseSlow();await run;
  });
});
