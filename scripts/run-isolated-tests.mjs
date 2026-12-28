/**
 * Safe entry points for database/auth tests; never fall back to a production DATABASE_URL.
 * CI creates an ephemeral PostgreSQL service. Neon Auth E2E requires a separately approved staging.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "dotenv";
import pg from "pg";

const root = resolve(import.meta.dirname, "..");
const tsx = resolve(root, "node_modules", "tsx", "dist", "cli.mjs");
const acceptedDbSchemes = new Set(["postgres:", "postgresql:"]);
const localDbHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

function checkedUrl(value, allowed, label) {
  if (!value) throw new Error(label + " is required; production defaults are not allowed.");
  let url;
  try { url = new URL(value); } catch { throw new Error(label + " must be a valid URL."); }
  if (!allowed.has(url.protocol) || !url.hostname) throw new Error(label + " has an unsupported protocol or host.");
  return url;
}

export function isolatedDatabaseUrl(env) {
  const value = env.EW_TEST_DATABASE_URL;
  const url = checkedUrl(value, acceptedDbSchemes, "EW_TEST_DATABASE_URL");
  if (!localDbHosts.has(url.hostname) || url.pathname !== "/ewmonitor_test" || url.search || url.hash || !url.port) {
    throw new Error("Isolated DB must be localhost with explicit port and database ewmonitor_test (no query options).");
  }
  return value;
}

function equivalentHost(left, right) {
  // Neon pooled/unpooled endpoints refer to the same database server.
  const normalize = (host) => host.toLowerCase().replace(/-pooler(?=\.)/, "");
  return normalize(left.hostname) === normalize(right.hostname);
}

export function stagingEnvironment(env, knownEnvs = []) {
  if (env.EW_TEST_CONFIRM_STAGING !== "EW_MONITOR_ISOLATED_STAGING") {
    throw new Error("Explicit staging confirmation EW_TEST_CONFIRM_STAGING=EW_MONITOR_ISOLATED_STAGING is required.");
  }
  const sources = [env, ...knownEnvs];
  const database = checkedUrl(env.EW_TEST_DATABASE_URL, acceptedDbSchemes, "EW_TEST_DATABASE_URL");
  const auth = checkedUrl(env.EW_TEST_NEON_AUTH_BASE_URL, new Set(["https:"]), "EW_TEST_NEON_AUTH_BASE_URL");
  const jwks = checkedUrl(env.EW_TEST_NEON_AUTH_JWKS_URL, new Set(["https:"]), "EW_TEST_NEON_AUTH_JWKS_URL");
  if (database.searchParams.has("host") || database.searchParams.has("hostaddr") || database.searchParams.has("dbname")) {
    throw new Error("Database host/name override parameters are forbidden.");
  }
  if (auth.username || auth.password || jwks.username || jwks.password || auth.host !== jwks.host) {
    throw new Error("Staging Auth and JWKS must share the HTTPS host and contain no embedded credentials.");
  }
  const denyMatchingHost = (target, keys) => {
    for (const source of sources) for (const key of keys) {
      if (!source[key]) continue;
      let configured;
      try { configured = new URL(source[key]); } catch { continue; }
      if (equivalentHost(target, configured)) {
        throw new Error("Staging test host matches configured runtime host; refusing to run.");
      }
    }
  };
  denyMatchingHost(database, ["DATABASE_URL", "DATABASE_URL_UNPOOLED"]);
  denyMatchingHost(auth, ["NEON_AUTH_BASE_URL", "NEON_AUTH_JWKS_URL"]);
  denyMatchingHost(jwks, ["NEON_AUTH_BASE_URL", "NEON_AUTH_JWKS_URL"]);
  return {
    ...isolatedEnv(env, env.EW_TEST_DATABASE_URL),
    NEON_AUTH_BASE_URL: env.EW_TEST_NEON_AUTH_BASE_URL,
    NEON_AUTH_JWKS_URL: env.EW_TEST_NEON_AUTH_JWKS_URL,
  };
}

function isolatedEnv(env, url) {
  // Explicit values prevent dotenv files loaded internally from overriding test targets.
  const clean = { ...env };
  for (const key of Object.keys(clean)) {
    if (/^(PG[A-Z]|NEON_|DATABASE_URL|CRON_SECRET|CREDENTIALS_ENCRYPTION_KEY)/.test(key)) delete clean[key];
  }
  return {
    ...clean,
    DATABASE_URL: url,
    DATABASE_URL_UNPOOLED: url,
    // Do not propagate live encryption keys or cron secrets into tests.
    CREDENTIALS_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    CRON_SECRET: randomBytes(32).toString("hex"),
    NODE_ENV: "test",
  };
}

async function preparePostgres(url, bootstrap) {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const { rows: [database] } = await client.query("SELECT current_database() AS name");
    if (database.name !== "ewmonitor_test") throw new Error("Unexpected connected database; refusing isolated tests.");
    const { rows: [tables] } = await client.query(
      "SELECT to_regclass('monitor.tenants') AS tenants, to_regclass('neon_auth.user') AS users"
    );
    if (tables.tenants && (await client.query("SELECT EXISTS (SELECT 1 FROM monitor.tenants) AS found")).rows[0].found) {
      throw new Error("Database contains tenants; use an empty disposable database.");
    }
    if (tables.users && (await client.query('SELECT EXISTS (SELECT 1 FROM neon_auth."user") AS found')).rows[0].found) {
      throw new Error("Database contains users; use an empty disposable database.");
    }
    if (bootstrap) {
      // Minimal local stand-in for Neon Auth foreign keys. Not a production migration.
      await client.query(`CREATE SCHEMA IF NOT EXISTS neon_auth;
        CREATE TABLE IF NOT EXISTS neon_auth."user" (
          id uuid PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE,
          "emailVerified" boolean NOT NULL DEFAULT false,
          "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now()
        );`);
    }
  } finally { await client.end(); }
}

function run(entry, env) {
  const result = spawnSync(process.execPath, [tsx, entry], { cwd: root, env, stdio: "inherit" });
  if (result.error || result.status !== 0) throw new Error("Command failed (" + entry + ").");
}

async function main(mode) {
  const env = process.env;
  if (mode === "postgres" || mode === "rls") {
    const url = isolatedDatabaseUrl(env);
    await preparePostgres(url, mode === "postgres");
    const safe = isolatedEnv(env, url);
    if (mode === "postgres") {
      run("db/migrate.ts", safe);
      // Reapply through the ledger: no SQL migration should execute a second time.
      run("db/migrate.ts", safe);
    }
    run("db/run-rls-test.ts", safe);
    return;
  }
  if (mode === "e2e") {
    const knownEnvs = [".env.local", ".env"].flatMap(file => {
      const path = resolve(root, file);
      return existsSync(path) ? [parse(readFileSync(path))] : [];
    });
    const safe = stagingEnvironment(env, knownEnvs);
    if (!existsSync(resolve(root, "dist/src/http-app.js"))) throw new Error("Run npm run build first.");
    run("src/verify-e2e.ts", safe);
    return;
  }
  if (mode === "migrate") {
    if (env.EW_CONFIRM_MIGRATION !== "EW_MONITOR_AUTHORIZED_MIGRATION") {
      throw new Error("Explicit authorization required: EW_CONFIRM_MIGRATION=EW_MONITOR_AUTHORIZED_MIGRATION. For tests use npm run check:db:isolated.");
    }
    run("db/migrate.ts", env);
    return;
  }
  throw new Error("Expected postgres, rls, e2e or migrate.");
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  main(process.argv[2]).catch(error => {
    // Never echo URL credentials or raw PostgreSQL messages from guard failures.
    console.error("Database/test runner:", error.message?.includes("://") ? "Invalid configuration." : error.message);
    process.exitCode = 1;
  });
}
