import { config as loadDotenv } from "dotenv";
import { Pool } from "pg";
import { runCollectorWithLock } from "../services/collect-lock.js";

loadDotenv({ path: ".env.local", quiet: true });
loadDotenv({ quiet: true });

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL não configurada.");
const pool = new Pool({ connectionString, max: 12, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000, query_timeout: 25_000 });
pool.on("error", (err) => console.error("[collector] pg pool error:", err.message));

const configured = Number(process.env.COLLECT_INTERVAL_MS ?? 30_000);
const intervalMs = Number.isFinite(configured) && configured >= 10_000
  ? Math.min(configured, 300_000) : 30_000;

let stopping = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let active: Promise<void> | undefined;

async function tick(): Promise<void> {
  try {
    const summary = await runCollectorWithLock({ db: pool, force: false });
    const message = `[collector ${new Date().toISOString()}] durationMs=${summary.durationMs} accounts=${summary.accountsProcessed} failed=${summary.accountsFailed} cadenceSkipped=${summary.accountsSkippedByCadence} lockSkipped=${Boolean(summary.skippedBecauseRunning)} readings=${summary.readingsUpserted}`;
    if (summary.accountsFailed > 0) console.error(message);
    else console.log(message);
  } catch (err) {
    console.error("[collector] tick error:", err);
  }
}

function schedule() {
  if (stopping) return;
  active = tick().finally(() => {
    active = undefined;
    if (!stopping) timer = setTimeout(schedule, intervalMs);
  });
}

async function shutdown() {
  if (stopping) return;
  stopping = true;
  if (timer) clearTimeout(timer);
  if (active) await active;
  await pool.end();
}

console.log(`Starting continuous collector daemon (eligibility check=${Math.round(intervalMs / 1000)}s; manufacturer cadence preserved)...`);
process.once("SIGINT", () => void shutdown().catch(console.error));
process.once("SIGTERM", () => void shutdown().catch(console.error));
schedule();
