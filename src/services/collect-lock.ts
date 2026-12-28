import crypto from "node:crypto";
import type { Pool } from "pg";
import type { FetchLike } from "../domain/adapter.js";
import { runCollector, type CollectSummary } from "./collect.js";

export const COLLECTOR_LOCK_KEY = "ewmonitor:collector:global";
export const DEFAULT_LEASE_TTL_SECONDS = 360;

export type LockedCollectResult = CollectSummary & { skippedBecauseRunning?: boolean };
export interface CollectorLease {
  db: Pool;
  signal: AbortSignal;
  fetchImpl: FetchLike;
}

function emptySkippedSummary(): LockedCollectResult {
  return { durationMs:0, accountsProcessed:0, accountsSkippedByCadence:0, accountsFailed:0,
    readingsUpserted:0, inverterReadingsUpserted:0, dailyUpserted:0, alertsOpened:0,
    alertsResolved:0, errors:[], accountTimings:[], skippedBecauseRunning:true };
}

/**
 * Mutating queries run under a transaction and a shared row lock on the lease.
 * A replacement owner cannot acquire the row while a fenced write is in flight;
 * expired/lost owners cannot start another write. Reads are cancellation checked
 * but don't hold the lease row. The collector only uses Pool.query, not connect.
 */
export function createFencedPool(pool: Pool, ownerId: string, signal: AbortSignal, onLost?: () => void): Pool {
  return new Proxy(pool, {
    get(target, property, receiver) {
      if (property !== "query") return Reflect.get(target, property, receiver);
      return async (sql: string, values?: unknown[]) => {
        signal.throwIfAborted();
        if (/^\s*SELECT\b/i.test(sql)) return target.query(sql, values);
        const client = await target.connect();
        try {
          await client.query("BEGIN");
          await client.query("SET LOCAL statement_timeout = '25s'");
          const guard = await client.query(
            "SELECT owner_id FROM monitor.collector_leases WHERE lock_key = $1 AND owner_id = $2 AND locked_until > clock_timestamp() FOR SHARE",
            [COLLECTOR_LOCK_KEY, ownerId]
          );
          if (!guard.rows.length) { onLost?.(); throw new Error("Collector lease expired or replaced"); }
          signal.throwIfAborted();
          const result = await client.query(sql, values);
          signal.throwIfAborted();
          await client.query("COMMIT");
          return result;
        } catch (error) {
          await client.query("ROLLBACK").catch(() => undefined);
          throw error;
        } finally { client.release(); }
      };
    },
  });
}

export function cancellableFetch(fetchImpl: FetchLike, signal: AbortSignal): FetchLike {
  return (input, init) => {
    signal.throwIfAborted();
    const combined = init?.signal ? AbortSignal.any([signal, init.signal]) : signal;
    return fetchImpl(input, {...init, signal: combined});
  };
}

/** Shared global lease retained during rollout so older cron/API collectors are mutually exclusive. */
export async function withCollectorLease<T>(options: {
  db: Pool; fetchImpl?: FetchLike; ttlSeconds?: number; signal?: AbortSignal;
}, work: (lease: CollectorLease) => Promise<T>): Promise<T | null> {
  const {db, ttlSeconds = DEFAULT_LEASE_TTL_SECONDS} = options;
  if (!Number.isFinite(ttlSeconds) || ttlSeconds < 3) throw new Error("Invalid collector lease TTL");
  options.signal?.throwIfAborted();
  const ownerId = crypto.randomUUID();
  const controller = new AbortController();
  const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let renewal: Promise<void> | undefined;
  let acquired = false;
  try {
    const acquireRes = await db.query<{ owner_id: string }>(
      `INSERT INTO monitor.collector_leases (lock_key, owner_id, locked_at, locked_until)
       VALUES ($1,$2,clock_timestamp(),clock_timestamp() + ($3 * interval '1 second'))
       ON CONFLICT (lock_key) DO UPDATE SET owner_id=EXCLUDED.owner_id,
         locked_at=clock_timestamp(), locked_until=clock_timestamp() + ($3 * interval '1 second')
       WHERE monitor.collector_leases.locked_until < clock_timestamp()
       RETURNING owner_id`, [COLLECTOR_LOCK_KEY,ownerId,ttlSeconds]
    );
    acquired = acquireRes.rows[0]?.owner_id === ownerId;
    if (!acquired) return null;
    signal.throwIfAborted();
    heartbeat = setInterval(() => {
      if (renewal || signal.aborted) return;
      renewal = db.query<{owner_id:string}>(
        `UPDATE monitor.collector_leases SET locked_until=clock_timestamp() + ($3 * interval '1 second')
         WHERE lock_key=$1 AND owner_id=$2 AND locked_until > clock_timestamp() RETURNING owner_id`,
        [COLLECTOR_LOCK_KEY,ownerId,ttlSeconds]
      ).then(res => {
        if (res.rows[0]?.owner_id !== ownerId) controller.abort(new Error("Collector lease lost"));
      }).catch(() => controller.abort(new Error("Collector lease renewal failed")))
        .finally(() => { renewal = undefined; });
    }, Math.max(1000, Math.min(60_000, ttlSeconds * 1000 / 3)));
    heartbeat.unref();
    const result = await work({
      db:createFencedPool(db,ownerId,signal,()=>controller.abort(new Error("Collector lease lost at write fence"))),signal,
      fetchImpl:cancellableFetch(options.fetchImpl ?? globalThis.fetch,signal)
    });
    if (renewal) await renewal;
    signal.throwIfAborted();
    return result;
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    if (renewal) await renewal;
    if (acquired) await db.query("DELETE FROM monitor.collector_leases WHERE lock_key=$1 AND owner_id=$2",
      [COLLECTOR_LOCK_KEY,ownerId]).catch(() => undefined);
  }
}

const inFlightByDb = new WeakMap<Pool, { scope: string; promise: Promise<LockedCollectResult> }>();

export async function runCollectorWithLock(options: {
  db: Pool; force: boolean; tenantId?: string; fetchImpl?: FetchLike; now?: Date; ttlSeconds?: number;
}): Promise<LockedCollectResult> {
  const {db, force, tenantId, now} = options;
  // Coalesce only identical authorization scope and collection mode; never return
  // another tenant's (or the global scheduler's) summary to a scoped caller.
  const scope = JSON.stringify([tenantId ?? null,force]);
  const existing = inFlightByDb.get(db);
  if (existing) return existing.scope === scope ? existing.promise : emptySkippedSummary();
  const promise = withCollectorLease(options, lease => runCollector({
    db:lease.db, fetchImpl:lease.fetchImpl, signal:lease.signal, force, now, tenantId
  })).then(result => result ?? emptySkippedSummary());
  inFlightByDb.set(db,{scope,promise});
  try { return await promise; }
  finally { if (inFlightByDb.get(db)?.promise === promise) inFlightByDb.delete(db); }
}
