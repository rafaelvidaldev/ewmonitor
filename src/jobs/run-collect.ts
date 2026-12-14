import { config as loadDotenv } from "dotenv";
import { Pool } from "pg";
import { runCollector } from "../services/collect.js";

loadDotenv({ path: ".env.local", quiet: true });
loadDotenv({ quiet: true });

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL não configurada no ambiente.");
  }

  const pool = new Pool({ connectionString, max: 10 });
  const force = process.argv.includes("--force");
  try {
    const summary = await runCollector({ db: pool, force });
    console.log("Collector finished:", JSON.stringify(summary, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Collector failed:", err);
  process.exit(1);
});
