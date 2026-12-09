import { Pool } from "pg";
import { neonEnv } from "./env.js";

// Use pooled DATABASE_URL with node-postgres Pool for long-running Node servers
// (per neon-postgres skill guidance).
export const pool = new Pool({
  connectionString: neonEnv.postgres.databaseUrl,
  max: 10,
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
