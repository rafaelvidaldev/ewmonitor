import { Pool, type PoolClient } from "pg";
import { neonEnv } from "./env.js";

// Use pooled DATABASE_URL with node-postgres Pool for long-running Node servers
// (per neon-postgres skill guidance).
export const pool = new Pool({
  connectionString: neonEnv.postgres.databaseUrl,
  max: 10,
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 30_000,
  query_timeout: 25_000,
});

pool.on("error", (err) => {
  console.error("[pg pool error]", err.message);
});

export interface DbHealth {
  database: string;
  dbUser: string;
  serverTime: string;
}

export async function checkDbHealth(): Promise<DbHealth> {
  const { rows } = await pool.query<{
    database: string;
    db_user: string;
    server_time: string;
  }>(
    "SELECT current_database() AS database, current_user AS db_user, now()::text AS server_time"
  );

  const row = rows[0];
  return {
    database: row.database,
    dbUser: row.db_user,
    serverTime: row.server_time,
  };
}

export async function getAuthUserById(userId: string): Promise<{
  id: string;
  email: string;
  name: string | null;
} | null> {
  const { rows } = await pool.query<{
    id: string;
    email: string;
    name: string | null;
  }>('SELECT id, email, name FROM neon_auth."user" WHERE id = $1 LIMIT 1', [
    userId,
  ]);

  return rows[0] ?? null;
}

/**
 * Executes a callback inside a transaction scoped to `monitor_app` (NOBYPASSRLS)
 * with `app.user_id` set to the verified Neon Auth user UUID.
 * Guarantees PostgreSQL RLS is enforced on every query.
 */
export async function withUserRls<T>(
  userId: string,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE monitor_app");
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
