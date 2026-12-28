import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";

/** Only disposable PostgreSQL is permitted, even when invoked directly. */
async function main(): Promise<void> {
  const connectionString = process.env.EW_TEST_DATABASE_URL;
  if (!connectionString) throw new Error("Explicit EW_TEST_DATABASE_URL for a disposable database is required.");
  const url = new URL(connectionString);
  if (!["postgres:","postgresql:"].includes(url.protocol) ||
      !["127.0.0.1","localhost","[::1]"].includes(url.hostname) ||
      url.pathname !== "/ewmonitor_test" || !url.port || url.search || url.hash)
    throw new Error("Use a local disposable database named ewmonitor_test with an explicit port.");
  const client = new Client({connectionString,connectionTimeoutMillis:5000});
  await client.connect();
  try {
    const actual = await client.query<{name:string}>("SELECT current_database() AS name");
    if(actual.rows[0]?.name!=="ewmonitor_test") throw new Error("Unexpected test database.");
    const preexisting = await client.query<{found:boolean}>("SELECT EXISTS (SELECT 1 FROM monitor.tenants) AS found");
    if(preexisting.rows[0]?.found) throw new Error("Test DB contains existing tenants; run in a fresh database.");
    for(const filename of ["rls_isolation_test.sql","tenant_link_isolation_test.sql","alert_incident_dedup_test.sql"]){
      const sql = fs.readFileSync(path.resolve(process.cwd(),"db","tests",filename),"utf8");
      await client.query(sql);
      console.log(`PASS: ${filename} completed cleanly (rolled back).`);
    }
  } finally { await client.end(); }
}
main().catch(err=>{
  // Do not include connection URI/credentials in output.
  console.error("FAIL: isolated RLS tests:", err instanceof Error && !err.message.includes("://") ? err.message : "invalid isolated database configuration");
  process.exitCode=1;
});
