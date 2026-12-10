import { pool } from "../db.js";
import { runCollector } from "../services/collect.js";

async function main(): Promise<void> {
  try {
    const summary = await runCollector({ db: pool });
    console.log("Collector finished:", JSON.stringify(summary, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Collector failed:", err);
  process.exit(1);
});
