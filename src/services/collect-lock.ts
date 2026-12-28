import crypto from "node:crypto";
import type { Pool } from "pg";
import type { FetchLike } from "../domain/adapter.js";
import { runCollector, type CollectSummary } from "./collect.js";

export const COLLECTOR_LOCK_KEY = "ewmonitor:collector:global";
export const DEFAULT_LEASE_TTL_SECONDS = 360;

export type LockedCollectResult = CollectSummary & {
  skippedBecauseRunning?: boolean;
};

const inFlightByDb = new WeakMap<Pool, Promise<LockedCollectResult>>();

function emptySkippedSummary(): LockedCollectResult {
  return {
    durationMs: 0,
    accountsProcessed: 0,
    accountsSkippedByCadence: 0,
    accountsFailed: 0,
    readingsUpserted: 0,
    inverterReadingsUpserted: 0,
    dailyUpserted: 0,
    alertsOpened: 0,
    alertsResolved: 0,
    errors: [],
    accountTimings: [],
    skippedBecauseRunning: true,
  };
}

/**
 * Acquires a PgBouncer-safe atomic TTL lease row in `monitor.collector_leases`
 * and coalesces concurrent callers inside the same process. Auto-expires after
 * 360s if a serverless function or CI runner crashes before releasing. Active jobs renew the lease.
 */
export async function runCollectorWithLock(options: {
  db: Pool;
  force: boolean;
  fetchImpl?: FetchLike;
  now?: Date;
  ttlSeconds?: number;
}): Promise<LockedCollectResult> {
  const {
    db,
    force,
    fetchImpl,
    now,
    ttlSeconds = DEFAULT_LEASE_TTL_SECONDS,
  } = options;

  const existing = inFlightByDb.get(db);
  if (existing) {
    return existing;
  }

  const ownerId = crypto.randomUUID();

  const run = (async (): Promise<LockedCollectResult> => {
    let acquired = false;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let renewal: Promise<void> | undefined;
    let leaseLost = false;
    try {
      const acquireRes = await db.query<{ owner_id: string }>(
        `INSERT INTO monitor.collector_leases (lock_key, owner_id, locked_at, locked_until)
         VALUES ($1, $2, now(), now() + ($3 * interval '1 second'))
         ON CONFLICT (lock_key) DO UPDATE SET
           owner_id = EXCLUDED.owner_id,
           locked_at = now(),
           locked_until = EXCLUDED.locked_until
         WHERE monitor.collector_leases.locked_until < now()
         RETURNING owner_id`,
        [COLLECTOR_LOCK_KEY, ownerId, ttlSeconds]
      );
      acquired = acquireRes.rows[0]?.owner_id === ownerId;
      if (!acquired) {
        return emptySkippedSummary();
      }

      heartbeat = setInterval(() => {
        if (renewal || leaseLost) return;
        renewal = db.query<{ owner_id: string }>(
          `UPDATE monitor.collector_leases
           SET locked_until = now() + ($3 * interval '1 second')
           WHERE lock_key = $1 AND owner_id = $2 AND locked_until > now()
           RETURNING owner_id`, [COLLECTOR_LOCK_KEY, ownerId, ttlSeconds]
        ).then((res) => {
          if (res.rows[0]?.owner_id !== ownerId) leaseLost = true;
        }).catch((err: unknown) => {
          console.error("[collector] lease renewal failed:", err instanceof Error ? err.message : String(err));
        }).finally(() => { renewal = undefined; });
      }, Math.max(1000, Math.min(60_000, ttlSeconds * 1000 / 3)));
      heartbeat.unref();

      const result = await runCollector({ db, force, fetchImpl, now });
      if (renewal) await renewal;
      if (leaseLost) throw new Error("Collector lease lost during execution");
      return result;
    } finally {
      if (heartbeat) clearInterval(heartbeat);
      if (renewal) await renewal;
      if (acquired) {
        await db
          .query(
            `DELETE FROM monitor.collector_leases
             WHERE lock_key = $1 AND owner_id = $2`,
            [COLLECTOR_LOCK_KEY, ownerId]
          )
          .catch(() => undefined);
      }
    }
  })();

  inFlightByDb.set(db, run);
  try {
    return await run;
  } finally {
    if (inFlightByDb.get(db) === run) {
      inFlightByDb.delete(db);
    }
  }
}
