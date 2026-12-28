import { setTimeout as delay } from "node:timers/promises";
import type { Pool } from "pg";
import type { ProviderKind } from "../domain/types.js";
import type { CollectSummary } from "./collect.js";
import { shouldCollectAccount } from "./collection-policy.js";

export interface ScheduledAccount {
  id: string;
  provider: ProviderKind;
  status: string;
  plantCount: number;
  lastAttempt: Date | null;
  lastOk: Date | null;
}

export async function listScheduledAccounts(db: Pool): Promise<ScheduledAccount[]> {
  const result = await db.query<{
    id:string; provider:ProviderKind; status:string; plant_count:number;
    last_attempt:Date|null; last_ok_at:Date|null;
  }>(`SELECT a.id,a.provider,a.status,a.last_ok_at,
       (SELECT count(*)::int FROM monitor.plants p WHERE p.provider_account_id=a.id AND p.active) AS plant_count,
       (SELECT max(ts) FROM monitor.integration_logs l WHERE l.provider_account_id=a.id AND l.endpoint IN ('collect-start','collect')) AS last_attempt
     FROM monitor.provider_accounts a WHERE EXISTS (
       SELECT 1 FROM monitor.plants p WHERE p.provider_account_id=a.id AND p.active
     )`);
  return result.rows.map(r => ({id:r.id,provider:r.provider,status:r.status,plantCount:r.plant_count,lastAttempt:r.last_attempt,lastOk:r.last_ok_at}));
}

interface RetryState { failures:number; eligibleAfter:number }
/** In-memory additional retry delay; durable minimum cadence/rate-limit state is checked in DB. */
export function retryDelayMs(failures: number, random = Math.random): number {
  if (failures <= 0) return 0;
  const base = Math.min(15 * 60_000, 30_000 * 2 ** Math.min(5, failures - 1));
  return Math.min(15 * 60_000, Math.round(base * (0.85 + random() * 0.3)));
}

export function eligibleAccounts(options: {
  accounts: ScheduledAccount[]; active: ReadonlySet<string>; retry: ReadonlyMap<string, RetryState>;
  slots: number; now: Date;
}): ScheduledAccount[] {
  const {accounts,active,retry,slots,now} = options;
  return accounts.filter(a => !active.has(a.id) && (retry.get(a.id)?.eligibleAfter ?? 0) <= now.getTime()
    && shouldCollectAccount({...a,now,force:false,plantCount:a.plantCount}))
    .sort((a,b) => (a.lastAttempt?.getTime() ?? 0) - (b.lastAttempt?.getTime() ?? 0) || a.id.localeCompare(b.id))
    .slice(0,Math.max(0,slots));
}

export interface SchedulerStats {
  activeAccounts:number;
  failedAccounts:number;
  lastCompletedTickAt?:string;
  lastSuccessfulTickAt?:string;
}

export async function runAccountScheduler(options: {
  signal: AbortSignal; intervalMs:number; concurrency:number;
  listAccounts: () => Promise<ScheduledAccount[]>;
  collect: (account: ScheduledAccount) => Promise<CollectSummary>;
  watchdog: () => Promise<unknown>;
  onStats?: (stats: SchedulerStats) => void;
  onError?: (error: unknown, kind: "account"|"discovery"|"watchdog") => void;
  now?: () => Date;
}): Promise<void> {
  const {signal, intervalMs, concurrency} = options;
  const now = options.now ?? (() => new Date());
  const active = new Map<string,Promise<void>>();
  const retry = new Map<string,RetryState>();
  const failed = new Set<string>();
  let watchdog: Promise<void>|undefined;
  const stats: SchedulerStats = {activeAccounts:0,failedAccounts:0};
  const publish = () => options.onStats?.({...stats,activeAccounts:active.size,failedAccounts:failed.size});
  const fail = (id:string) => {
    failed.add(id);
    const failures = (retry.get(id)?.failures ?? 0) + 1;
    retry.set(id,{failures,eligibleAfter:now().getTime()+retryDelayMs(failures)});
  };
  const start = (account:ScheduledAccount) => {
    const task = Promise.resolve().then(() => {
      signal.throwIfAborted();
      return options.collect(account);
    }).then(summary => {
      if (signal.aborted) return;
      stats.lastCompletedTickAt = now().toISOString();
      if (summary.accountsFailed > 0) fail(account.id);
      else if (summary.accountsProcessed > 0) {
        failed.delete(account.id); retry.delete(account.id);
        stats.lastSuccessfulTickAt = now().toISOString();
      }
    }).catch(error => {
      if (!signal.aborted) { fail(account.id); options.onError?.(error,"account"); }
    }).finally(() => { active.delete(account.id); publish(); });
    active.set(account.id,task);
  };
  try {
    while (!signal.aborted) {
      // Watchdog is independent even during slow or failed provider requests.
      if (!watchdog) watchdog = Promise.resolve().then(() => options.watchdog())
        .then(() => undefined).catch(error => { if(!signal.aborted) options.onError?.(error,"watchdog"); })
        .finally(() => { watchdog=undefined; });
      try {
        const accounts = await options.listAccounts();
        const known = new Set(accounts.map(a => a.id));
        for (const id of failed) if (!known.has(id) && !active.has(id)) failed.delete(id);
        for (const id of retry.keys()) if (!known.has(id) && !active.has(id)) retry.delete(id);
        if (signal.aborted) break;
        for (const account of eligibleAccounts({accounts,active:new Set(active.keys()),retry,
          slots:concurrency-active.size,now:now()})) start(account);
      } catch (error) { if(!signal.aborted) options.onError?.(error,"discovery"); }
      publish();
      await delay(intervalMs, undefined,{signal}).catch(error => { if(!signal.aborted) throw error; });
    }
  } finally {
    await Promise.allSettled([...active.values(),...(watchdog?[watchdog]:[])]);
    publish();
  }
}
