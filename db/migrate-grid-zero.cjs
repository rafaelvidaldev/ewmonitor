const fs = require("node:fs");
const path = require("node:path");
const MIGRATION = "0009_monitor_plant_export_mode.sql";

async function applyGridZeroMigration(client, sql) {
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '30s'");
    const preflight = await client.query(`
      SELECT to_regclass('monitor.plants') IS NOT NULL
         AND to_regclass('monitor.provider_accounts') IS NOT NULL
         AND to_regclass('monitor.readings') IS NOT NULL
         AND to_regclass('monitor.schema_migrations') IS NOT NULL
         AND (SELECT count(*) FROM information_schema.columns
              WHERE table_schema = 'monitor' AND table_name = 'plants'
                AND column_name IN ('system_type', 'has_meter', 'has_battery')) = 3 AS ready
    `);
    if (preflight.rows[0]?.ready !== true) {
      throw new Error("Expected EWMonitor schema or migration ledger missing; no migration applied.");
    }
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["ewmonitor:schema:0009"]);
    const recorded = await client.query(
      "SELECT EXISTS (SELECT 1 FROM monitor.schema_migrations WHERE filename = $1) AS applied",
      [MIGRATION]
    );
    const alreadyApplied = recorded.rows[0]?.applied === true;
    if (!alreadyApplied) await client.query(sql);

    const check = await client.query(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'monitor' AND table_name = 'plants'
          AND column_name = 'export_mode' AND data_type = 'text' AND is_nullable = 'YES'
      ) AS column_ok, EXISTS (
        SELECT 1 FROM pg_constraint c
        WHERE c.conrelid = 'monitor.plants'::regclass AND c.contype = 'c' AND c.convalidated
          AND pg_get_constraintdef(c.oid) LIKE '%export_mode%'
          AND pg_get_constraintdef(c.oid) LIKE '%unrestricted%'
          AND pg_get_constraintdef(c.oid) LIKE '%zero_export%'
          AND pg_get_constraintdef(c.oid) LIKE '%limited%'
      ) AS constraint_ok,
      has_column_privilege('monitor_app', 'monitor.plants', 'export_mode', 'SELECT') AS app_read_ok
    `);
    const verified = check.rows[0];
    if (!verified?.column_ok || !verified?.constraint_ok || !verified?.app_read_ok) {
      throw new Error("Export mode schema verification failed; transaction rolled back.");
    }
    if (!alreadyApplied) {
      await client.query(
        "INSERT INTO monitor.schema_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING", [MIGRATION]
      );
    }
    await client.query("COMMIT");
    return { migration: MIGRATION, alreadyApplied, verified: true };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  }
}

async function main() {
  const { Client } = require("pg");
  // Use the same authorized DATABASE_URL as EWMonitor's existing production collector.
  // Never print connection credentials, rows or customer data.
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not configured.");
  const client = new Client({ connectionString, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    const sql = fs.readFileSync(path.join(__dirname, "migrations", MIGRATION), "utf8");
    const result = await applyGridZeroMigration(client, sql);
    console.log(JSON.stringify(result));
  } finally {
    await client.end();
  }
}
if (require.main === module) main().catch((err) => {
  // Do not emit driver connection information or statement parameters in CI logs.
  console.error("Grid-zero migration failed:", err.code ? `PostgreSQL error ${err.code}` : err.message);
  process.exitCode = 1;
});
module.exports = { applyGridZeroMigration };
