const assert = require("node:assert/strict");
const test = require("node:test");
const {report} = require("../collector-health.cjs");

test("health report uses read-only transaction and releases the connection", async () => {
  const calls = [], rows = [{provider: "foxess", active_plants: 2, fresh_plants: 1}];
  let released = false;
  const db = {connect: async () => ({query: async sql => {calls.push(sql); return {rows};}, release: () => released = true})};
  assert.deepEqual(await report(db), rows);
  assert.equal(calls[0], "BEGIN READ ONLY");
  assert.match(calls[2], /latest_record_at/);
  assert.match(calls[2], /fresh_measured_plants/);
  assert.match(calls[2], /fresh_received_only_plants/);
  assert.match(calls[2], /fresh_unverified_plants/);
  assert.match(calls[2], /collect-start/);
  assert.equal(calls.at(-1), "COMMIT");
  assert.ok(released);
});
test("read error rolls back and releases the connection", async () => {
  const calls = [];
  let released = false;
  const db = {connect: async () => ({query: async sql => {calls.push(sql); if (sql.startsWith("\nWITH")) throw new Error("read failed"); return {rows: []};}, release: () => released = true})};
  await assert.rejects(report(db), /read failed/);
  assert.equal(calls.at(-1), "ROLLBACK");
  assert.ok(released);
});
