import { pool } from "../db.js";
import { runCollectorWithLock } from "../services/collect-lock.js";

const INTERVAL_MS = Number(process.env.COLLECT_INTERVAL_MS ?? 5 * 60_000);

async function tick(): Promise<void> {
  try {
    const summary = await runCollectorWithLock({ db: pool, force: false });
    console.log(
      `[collector ${new Date().toISOString()}] durationMs=${summary.durationMs} accounts=${summary.accountsProcessed} skipped=${Boolean(summary.skippedBecauseRunning)} readings=${summary.readingsUpserted} invReadings=${summary.inverterReadingsUpserted} alertsOpened=${summary.alertsOpened}`
    );
  } catch (err) {
    console.error("[collector] tick error:", err);
  }
}

console.log(
  `Starting continuous collector daemon (interval=${Math.round(
    INTERVAL_MS / 1000
  )}s)...`
);
void tick();
const timer = setInterval(() => void tick(), INTERVAL_MS);

const shutdown = async () => {
  clearInterval(timer);
  await pool.end();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
