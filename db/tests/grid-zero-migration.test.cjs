const { test } = require("node:test");
const assert = require("node:assert/strict");
const { applyGridZeroMigration } = require("../migrate-grid-zero.cjs");

function mockClient({ ready = true, applied = false, column_ok = true, constraint_ok = true, app_read_ok = true } = {}) {
  const calls = [];
  return { calls, async query(sql, params) {
    calls.push({ sql, params });
    if (sql.includes("AS ready")) return { rows: [{ ready }] };
    if (sql.includes("AS applied")) return { rows: [{ applied }] };
    if (sql.includes("AS column_ok")) return { rows: [{ column_ok, constraint_ok, app_read_ok }] };
    return { rows: [] };
  }};
}
const migrationSql = "ALTER TABLE monitor.plants ADD COLUMN export_mode text";
test("applies only grid-zero migration and records it in a transaction", async () => {
  const client = mockClient();
  const result = await applyGridZeroMigration(client, migrationSql);
  assert.equal(result.verified, true);
  assert.equal(result.alreadyApplied, false);
  assert.ok(client.calls.some(c => c.sql === migrationSql));
  assert.ok(client.calls.some(c => c.sql.includes("INSERT INTO monitor.schema_migrations")));
  assert.equal(client.calls.at(-1).sql, "COMMIT");
});
test("rechecks an already-recorded migration without writing", async () => {
  const client = mockClient({ applied: true });
  assert.equal((await applyGridZeroMigration(client, migrationSql)).alreadyApplied, true);
  assert.ok(!client.calls.some(c => c.sql === migrationSql || c.sql.includes("INSERT INTO")));
});
test("refuses a database without the expected schema", async () => {
  const client = mockClient({ ready: false });
  await assert.rejects(applyGridZeroMigration(client, migrationSql), /expected EWMonitor schema/i);
  assert.ok(!client.calls.some(c => c.sql === migrationSql));
  assert.equal(client.calls.at(-1).sql, "ROLLBACK");
});
test("rolls back if column, constraint or app privilege is not verified", async () => {
  for (const overrides of [{column_ok:false}, {constraint_ok:false}, {app_read_ok:false}]) {
    const client = mockClient(overrides);
    await assert.rejects(applyGridZeroMigration(client, migrationSql), /verification failed/);
    assert.equal(client.calls.at(-1).sql, "ROLLBACK");
    assert.ok(!client.calls.some(c => c.sql.includes("INSERT INTO monitor.schema_migrations")));
  }
});
