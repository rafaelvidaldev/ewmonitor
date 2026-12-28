const test = require("node:test");
const assert = require("node:assert/strict");
const {applySecurityMigrations,MIGRATIONS}=require("../migrate-security.cjs");
const keys=["alert_columns_ok","alert_constraint_ok","alert_audit_ok","guard_ok","policy_ok","permission_ok","acl_ok","dedup_indexes_ok"];
function mock({ready=true,verified=true,previous=true,applied=false,invalid=0}={}){
  const calls=[];
  const client={query:async(sql,args=[])=>{
    calls.push({sql,args});
    if(sql.includes("AS ready"))return {rows:[{ready}]};
    if(sql.includes("AS invalid_links"))return {rows:[{invalid_links:invalid}]};
    if(sql.includes("AS duplicates"))return {rows:[{duplicates:3}]};
    if(sql.includes("0009_monitor_plant_export_mode.sql"))return {rows:[{applied:previous}]};
    if(sql.includes("SELECT EXISTS (SELECT 1 FROM monitor.schema_migrations WHERE filename=$1)"))return {rows:[{applied}]};
    if(sql.includes("AS alert_columns_ok"))return {rows:[Object.fromEntries(keys.map(k=>[k,verified]))]};
    return {rows:[]};
  }};
  return {calls,client};
}
test("applies only three targeted migrations atomically and reports aggregate legacy links",async()=>{
  const {client,calls}=mock({invalid:2});
  const r=await applySecurityMigrations(client,["migration A","migration B","migration C"]);
  assert.deepEqual(r,{verified:true,applied:MIGRATIONS,alreadyApplied:[],legacyLinksRequiringReview:2,duplicateRegionalIncidents:3});
  assert.equal(calls[0].sql,"BEGIN"); assert.equal(calls.at(-1).sql,"COMMIT");
  assert.ok(calls.some(c=>c.sql==="migration A"));assert.ok(calls.some(c=>c.sql==="migration B"));
  assert.ok(calls.every(c=>!c.sql.startsWith("DELETE")));
});
test("rechecks recorded migrations without executing SQL",async()=>{
  const {client,calls}=mock({applied:true});
  const r=await applySecurityMigrations(client,["migration A","migration B","migration C"]);
  assert.deepEqual(r.alreadyApplied,MIGRATIONS);
  assert.ok(!calls.some(c=>c.sql==="migration A"||c.sql==="migration B"));
});
test("refuses wrong DB baseline and rolls back failed verification",async()=>{
  for(const x of [{ready:false},{previous:false},{verified:false}]){
    const {client,calls}=mock(x);
    await assert.rejects(applySecurityMigrations(client,["migration A","migration B","migration C"]));
    assert.equal(calls.at(-1).sql,"ROLLBACK");
    if(x.ready===false||x.previous===false)assert.ok(!calls.some(c=>c.sql==="migration A"));
  }
});
