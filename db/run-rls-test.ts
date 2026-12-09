import fs from "node:fs";
import path from "node:path";
import { config as loadDotenv } from "dotenv";
import { Client } from "pg";

loadDotenv({ path: ".env.local", quiet: true });
loadDotenv({ quiet: true });

async function main(): Promise<void> {
  const connectionString =
    process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error("DATABASE_URL_UNPOOLED (or DATABASE_URL) is required.");
  }

  const sqlPath = path.resolve(
    process.cwd(),
    "db",
    "tests",
    "rls_isolation_test.sql"
  );
  const sql = fs.readFileSync(sqlPath, "utf8");

  const client = new Client({ connectionString });
  client.on("notice", (n) => {
    if (n.message) console.log(`[pg:notice] ${n.message}`);
  });

  await client.connect();
  try {
    await client.query(sql);
    console.log("PASS: rls_isolation_test.sql completed cleanly (rolled back).");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("FAIL: rls_isolation_test.sql:", err);
  process.exit(1);
});
