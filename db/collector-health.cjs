// Aggregate read-only telemetry audit. No plant names, IDs, credentials or raw readings.
const { Pool } = require("pg");
const SQL = `
WITH latest AS (
  SELECT a.provider, p.id IS NOT NULL AS has_plant, r.ts, r.raw->>'_ew_timestamp_source' AS timestamp_source
  FROM monitor.provider_accounts a
  LEFT JOIN monitor.plants p ON p.provider_account_id = a.id AND p.active
  LEFT JOIN LATERAL (
    SELECT ts, raw FROM monitor.readings WHERE plant_id = p.id ORDER BY ts DESC LIMIT 1
  ) r ON true
), coverage AS (
  SELECT provider,
    count(*) FILTER (WHERE has_plant)::int AS active_plants,
    count(*) FILTER (WHERE has_plant AND ts >= now() - interval '10 minutes' AND ts <= now() + interval '5 minutes')::int AS fresh_plants,
    count(*) FILTER (WHERE has_plant AND timestamp_source = 'measurement' AND ts >= now() - interval '10 minutes' AND ts <= now() + interval '5 minutes')::int AS fresh_measured_plants,
    count(*) FILTER (WHERE has_plant AND timestamp_source = 'received' AND ts >= now() - interval '10 minutes' AND ts <= now() + interval '5 minutes')::int AS fresh_received_only_plants,
    count(*) FILTER (WHERE has_plant AND COALESCE(timestamp_source,'unknown') NOT IN ('measurement','received') AND ts >= now() - interval '10 minutes' AND ts <= now() + interval '5 minutes')::int AS fresh_unverified_plants,
    count(*) FILTER (WHERE has_plant AND ts IS NULL)::int AS plants_without_readings,
    count(*) FILTER (WHERE has_plant AND (ts < now() - interval '10 minutes' OR ts > now() + interval '5 minutes'))::int AS stale_plants,
    max(ts) FILTER (WHERE ts <= now() + interval '5 minutes') AS latest_record_at,
    count(*) FILTER (WHERE has_plant AND timestamp_source = 'received')::int AS plants_with_reception_time
  FROM latest GROUP BY provider
), account_health AS (
  SELECT a.provider,
    max(success.ts) AS last_successful_collection_at,
    max(l.ts) AS last_collection_attempt_at,
    count(*) FILTER (WHERE a.status <> 'ok')::int AS accounts_with_errors
  FROM monitor.provider_accounts a
  LEFT JOIN LATERAL (
    SELECT ts FROM monitor.integration_logs WHERE provider_account_id = a.id AND endpoint IN ('collect','collect-start')
    ORDER BY ts DESC LIMIT 1
  ) l ON true
  LEFT JOIN LATERAL (
    SELECT ts FROM monitor.integration_logs WHERE provider_account_id=a.id AND endpoint='collect' AND ok=true ORDER BY ts DESC LIMIT 1
  ) success ON true
  GROUP BY a.provider
)
SELECT c.*, h.last_successful_collection_at, h.last_collection_attempt_at, h.accounts_with_errors
FROM coverage c JOIN account_health h USING(provider) ORDER BY c.provider`;

async function report(db) {
  const client = await db.connect();
  try {
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL statement_timeout = '15s'");
    const { rows } = await client.query(SQL);
    await client.query("COMMIT");
    return rows;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
async function main() {
  const pool = new Pool({connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000, max: 1});
  try {
    console.log("Aggregate collection health:", JSON.stringify({ checkedAt: new Date().toISOString(), providers: await report(pool) }, null, 2));
  } finally { await pool.end(); }
}
module.exports = {report};
if (require.main === module) main().catch(error => {
  // Log only the error class/code; connection strings and database details stay private.
  console.error("Collection health check failed", error.code ?? error.name);
  process.exitCode = 1;
});
