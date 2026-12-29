import { config as loadDotenv } from "dotenv";
import { Pool } from "pg";
import { setTimeout as delay } from "node:timers/promises";
import { withCollectorLease } from "../services/collect-lock.js";
import { runCollector } from "../services/collect.js";
import { listScheduledAccounts, runAccountScheduler, type SchedulerStats } from "../services/account-scheduler.js";
import { CollectorHeartbeat } from "../operations/heartbeat.js";

loadDotenv({path:".env.local",quiet:true});
loadDotenv({quiet:true});
const connectionString=process.env.DATABASE_URL;
if(!connectionString) throw new Error("DATABASE_URL não configurada.");
const pool=new Pool({connectionString,max:12,connectionTimeoutMillis:10_000,idleTimeoutMillis:30_000,query_timeout:25_000});
pool.on("error",err=>console.error("[collector] pg pool error:",err.message));
const configured=Number(process.env.COLLECT_INTERVAL_MS ?? 30_000);
const intervalMs=Number.isFinite(configured)&&configured>=10_000 ? Math.min(configured,300_000):30_000;
const configuredConcurrency=Number(process.env.COLLECT_CONCURRENCY ?? 4);
const concurrency=Number.isInteger(configuredConcurrency)&&configuredConcurrency>=1 ? Math.min(configuredConcurrency,8):4;

const stop=new AbortController();
const heartbeat=new CollectorHeartbeat();
let stats:SchedulerStats={activeAccounts:0,failedAccounts:0};
let started=false;
const publish=async()=> {
  try { await heartbeat.publish({state:stop.signal.aborted?"stopping":!started?"starting":stats.activeAccounts?"running":"idle",...stats}); }
  catch(error){ console.error("[collector] heartbeat write failed",error instanceof Error ? error.name : "Error"); }
};

async function main(){
  await publish();
  const pulse=setInterval(()=>void publish(),15_000); pulse.unref();
  try {
    console.log(`Starting account scheduler (eligibility=${intervalMs/1000}s, max concurrency=${concurrency})`);
    while(!stop.signal.aborted){
      try {
        await withCollectorLease({db:pool,signal:stop.signal},async lease=>{
          started=true;
          await runAccountScheduler({
            signal:lease.signal,intervalMs,concurrency,
            listAccounts:()=>listScheduledAccounts(lease.db),
            collect:async account=>{
              const summary=await runCollector({db:lease.db,fetchImpl:lease.fetchImpl,signal:lease.signal,accountId:account.id,force:false});
              console.log(JSON.stringify({event:"collector-account",provider:account.provider,durationMs:summary.durationMs,processed:summary.accountsProcessed,failed:summary.accountsFailed,readings:summary.readingsUpserted}));
              return summary;
            },
            watchdog:async()=> {
              const summary=await runCollector({db:lease.db,fetchImpl:lease.fetchImpl,signal:lease.signal,watchdogOnly:true,force:false});
              console.log(JSON.stringify({event:"collector-watchdog",durationMs:summary.durationMs,phaseTimings:summary.phaseTimings,opened:summary.alertsOpened,resolved:summary.alertsResolved,notificationFailures:summary.watchdogNotificationFailures??0}));
              return summary;
            },
            onStats:value=>{stats=value;void publish();},
            onError:(error,kind)=>console.error(`[collector] ${kind}:`,error instanceof Error ? error.message : String(error))
          });
          return true;
        });
      } catch(error){if(!stop.signal.aborted)console.error("[collector] lease loop:",error instanceof Error?error.message:String(error));}
      started=true;
      await delay(intervalMs,undefined,{signal:stop.signal}).catch(error=>{if(!stop.signal.aborted)throw error;});
    }
  } finally { clearInterval(pulse); await publish(); await pool.end(); }
}
process.once("SIGTERM",()=>stop.abort());
process.once("SIGINT",()=>stop.abort());
main().catch(error=>{console.error("[collector] fatal",error);process.exitCode=1;});
