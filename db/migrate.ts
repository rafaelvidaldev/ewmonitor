import fs from "node:fs";
import path from "node:path";
import { config as loadDotenv } from "dotenv";
import { Client } from "pg";

loadDotenv({ path: ".env.local", quiet: true });
loadDotenv({ quiet: true });

const migrationsDir = path.resolve(process.cwd(), "db", "migrations");

async function main(): Promise<void> {
  // Always run schema migrations over the direct (unpooled) connection string
  // per neon-postgres skill best practices.
  const connectionString =
    process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error("DATABASE_URL_UNPOOLED (or DATABASE_URL) is required.");
  }

  const client = new Client({ connectionString });
  client.on("notice", (n) => {
    if (n.message) console.log(`[pg:notice] ${n.message}`);
  });

  await client.connect();

  try {
    await client.query("CREATE SCHEMA IF NOT EXISTS monitor;");
    await client.query(`
      CREATE TABLE IF NOT EXISTS monitor.schema_migrations (
        filename text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    const appliedRes = await client.query<{ filename: string }>(
      "SELECT filename FROM monitor.schema_migrations ORDER BY filename"
    );
    const applied = new Set(appliedRes.rows.map((r) => r.filename));

    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    for (const file of files) {
      if (applied.has(file)) {
        console.log(`SKIP  ${file} (already applied)`);
        continue;
      }

      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      console.log(`APPLY ${file} ...`);
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          "INSERT INTO monitor.schema_migrations (filename) VALUES ($1)",
          [file]
        );
        await client.query("COMMIT");
        console.log(`OK    ${file}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(
          `Migration ${file} failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    console.log("All migrations are up to date.");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
