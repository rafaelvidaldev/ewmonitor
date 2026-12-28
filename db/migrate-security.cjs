/** Applies only the reviewed security/alert-mode migrations to the authorized EWMonitor DB.
 * Transactional, idempotent and aggregate-only output. Existing telemetry or customer links are never deleted.
 */
const fs = require("node:fs");
const path = require("node:path");

const MIGRATIONS = ["0010_monitor_alert_modes.sql", "0011_monitor_tenant_link_isolation.sql", "0012_monitor_alert_incident_dedup.sql"];

async function applySecurityMigrations(client, sqls) {
  if (sqls.length !== MIGRATIONS.length || sqls.some(s => typeof s !== "string" || s.trim() === ""))
    throw new Error("Expected the three reviewed EWMonitor migrations.");
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '30s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["ewmonitor:schema:security"]);
    const preflight = await client.query(`
      SELECT to_regclass('monitor.plants') IS NOT NULL
         AND to_regclass('monitor.members') IS NOT NULL
         AND to_regclass('monitor.tenants') IS NOT NULL
         AND to_regclass('monitor.plant_customers') IS NOT NULL
         AND to_regclass('monitor.schema_migrations') IS NOT NULL
         AND to_regclass('monitor.alerts') IS NOT NULL
         AND to_regclass('monitor.push_tokens') IS NOT NULL
         AND to_regprocedure('monitor.has_plant_access(uuid)') IS NOT NULL
         AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='monitor'
           AND table_name='plants' AND column_name='export_mode') AS ready
    `);
    if (preflight.rows[0]?.ready !== true) throw new Error("Expected production monitoring schema not found; no migration applied.");

    // Aggregate preflight: no names, identifiers, addresses or raw customer records.
    // Invalid legacy links are preserved for reconciliation, but must no longer grant cross-tenant access.
    const legacy = await client.query(`
      SELECT count(*)::int AS invalid_links
      FROM monitor.plant_customers pc JOIN monitor.plants p ON p.id=pc.plant_id
      WHERE NOT EXISTS (SELECT 1 FROM monitor.members m
        WHERE m.tenant_id=p.tenant_id AND m.user_id=pc.user_id AND m.role='cliente')
    `);
    const invalidLinks = Number(legacy.rows[0]?.invalid_links);
    if (!Number.isInteger(invalidLinks) || invalidLinks < 0) throw new Error("Unable to verify aggregate preflight.");

    const regional = await client.query(`
      SELECT COALESCE(sum(n-1),0)::int AS duplicates FROM (
        SELECT count(*) AS n FROM monitor.alerts
        WHERE type='regional_outage' AND plant_id IS NULL AND status <> 'resolvido'
          AND nullif(btrim(data->>'city'),'') IS NOT NULL
        GROUP BY tenant_id, lower(btrim(data->>'city')) HAVING count(*)>1
      ) q
    `);
    const duplicateRegionalIncidents = Number(regional.rows[0]?.duplicates);
    if (!Number.isInteger(duplicateRegionalIncidents) || duplicateRegionalIncidents < 0)
      throw new Error("Unable to verify regional incident preflight.");

    // Require prior migration and the standard ledger; never opportunistically apply unrelated migrations.
    const previous = await client.query("SELECT EXISTS (SELECT 1 FROM monitor.schema_migrations WHERE filename = '0009_monitor_plant_export_mode.sql') AS applied");
    if (previous.rows[0]?.applied !== true) throw new Error("Migration 0009 is not recorded; reconcile baseline first.");
    const applied = [];
    const skipped = [];
    for (let i=0; i<MIGRATIONS.length; i++) {
      const filename = MIGRATIONS[i];
      const exists = await client.query("SELECT EXISTS (SELECT 1 FROM monitor.schema_migrations WHERE filename=$1) AS applied", [filename]);
      if (exists.rows[0]?.applied === true) { skipped.push(filename); continue; }
      await client.query(sqls[i]);
      await client.query("INSERT INTO monitor.schema_migrations (filename) VALUES ($1)", [filename]);
      applied.push(filename);
    }
    const verification = await client.query(`
      SELECT
      (SELECT count(*) FROM information_schema.columns
        WHERE table_schema='monitor' AND table_name='tenants'
          AND column_name IN ('alert_generation_enabled','alert_notifications_enabled')
          AND data_type='boolean' AND is_nullable='NO') = 2 AS alert_columns_ok,
      EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid='monitor.tenants'::regclass
        AND c.conname='monitor_alert_mode_consistent' AND c.convalidated) AS alert_constraint_ok,
      to_regclass('monitor.alert_mode_audit') IS NOT NULL AND NOT has_table_privilege('monitor_app','monitor.alert_mode_audit','SELECT') AS alert_audit_ok,
      EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid='monitor.plant_customers'::regclass
        AND t.tgname='enforce_plant_customer_tenant' AND NOT t.tgisinternal AND t.tgenabled IN ('O','A')) AS guard_ok,
      EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='monitor' AND p.tablename='plant_customers'
        AND p.policyname='plant_customers_admin_write' AND p.with_check LIKE '%can_link_plant_customer%') AS policy_ok,
      has_function_privilege('monitor_app','monitor.can_link_plant_customer(uuid,uuid)','EXECUTE') AS permission_ok,
      (SELECT pg_get_functiondef('monitor.has_plant_access(uuid)'::regprocedure)) LIKE '%m.tenant_id = p.tenant_id%' AS acl_ok,
      (SELECT count(*) FROM pg_index i JOIN pg_class c ON i.indexrelid=c.oid
        JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='monitor' AND c.relname IN ('idx_monitor_alerts_one_region_per_city','idx_monitor_alerts_one_unresolved_per_mppt','idx_monitor_alerts_one_unresolved_per_plant_type') AND i.indisunique AND i.indisvalid) = 3 AS dedup_indexes_ok
    `);
    const verified = verification.rows[0] ?? {};
    if (!["alert_columns_ok","alert_constraint_ok","alert_audit_ok","guard_ok","policy_ok","permission_ok","acl_ok","dedup_indexes_ok"].every(k => verified[k] === true))
      throw new Error("Post-migration verification failed; rolled back.");
    await client.query("COMMIT");
    return { verified:true, applied, alreadyApplied:skipped, legacyLinksRequiringReview:invalidLinks, duplicateRegionalIncidents };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  }
}

async function main() {
  const { Client } = require("pg");
  // Secret is the existing authorized collector database. Never print connection information.
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured.");
  const client = new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000});
  await client.connect();
  try {
    const sqls = MIGRATIONS.map(f=>fs.readFileSync(path.join(__dirname,"migrations",f),"utf8"));
    const result = await applySecurityMigrations(client, sqls);
    console.log(JSON.stringify(result));
  } finally { await client.end(); }
}
if (require.main === module) main().catch(err=>{
  console.error("Security migration failed:", err.code ? `PostgreSQL error ${err.code}` : err.message);
  process.exitCode = 1;
});
module.exports = { applySecurityMigrations, MIGRATIONS };
