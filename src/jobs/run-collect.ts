import { config as loadDotenv } from "dotenv";
import { Pool } from "pg";
import { runCollectorWithLock } from "../services/collect-lock.js";

loadDotenv({ path: ".env.local", quiet: true });
loadDotenv({ quiet: true });

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL não configurada no ambiente.");
  }

  const pool = new Pool({
    connectionString,
    max: 12,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    query_timeout: 25_000,
  });
  pool.on("error", (err) => {
    console.error("[pg pool error]", err.message);
  });

  const force = process.argv.includes("--force");
  try {
    const summary = await runCollectorWithLock({ db: pool, force });
    console.log("Collector finished:", JSON.stringify(summary, null, 2));
    if (summary.watchdogNotificationFailures) {
      console.error(`Watchdog notification delivery failed for ${summary.watchdogNotificationFailures} incident(s).`);
      process.exitCode = 1;
    }
    if (summary.accountsFailed > 0) {
      console.error(`Collector incomplete: ${summary.accountsFailed} account(s) failed or returned incomplete telemetry.`);
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Collector failed:", err);
  process.exit(1);
});
