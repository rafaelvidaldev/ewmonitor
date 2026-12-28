import assert from "node:assert/strict";
import { test } from "node:test";
import { isolatedDatabaseUrl, stagingEnvironment } from "../run-isolated-tests.mjs";

test("local RLS and migrations refuse missing, remote, production, override and wrong database URLs", () => {
  for (const env of [
    { DATABASE_URL: "postgres://postgres:password@localhost:5432/ewmonitor_test" },
    { EW_TEST_DATABASE_URL: "postgres://postgres:password@remote.invalid:5432/ewmonitor_test" },
    { EW_TEST_DATABASE_URL: "postgres://postgres:password@localhost:5432/neondb" },
    { EW_TEST_DATABASE_URL: "postgres://postgres:password@localhost:5432/ewmonitor_test?host=remote.invalid" },
    { EW_TEST_DATABASE_URL: "postgres://postgres:password@localhost/ewmonitor_test" },
  ]) assert.throws(() => isolatedDatabaseUrl(env));
  assert.match(isolatedDatabaseUrl({ EW_TEST_DATABASE_URL: "postgres://postgres:password@localhost:55432/ewmonitor_test" }), /ewmonitor_test$/);
});

const testEnv = {
  EW_TEST_CONFIRM_STAGING: "EW_MONITOR_ISOLATED_STAGING",
  EW_TEST_DATABASE_URL: "postgres://user:fake@staging.invalid:5432/staging",
  EW_TEST_NEON_AUTH_BASE_URL: "https://auth-staging.invalid",
  EW_TEST_NEON_AUTH_JWKS_URL: "https://auth-staging.invalid/.well-known/jwks.json",
  DATABASE_URL: "postgres://user:fake@production.invalid:5432/neondb",
  NEON_AUTH_BASE_URL: "https://auth-prod.invalid",
  CREDENTIALS_ENCRYPTION_KEY: "prod-key",
  CRON_SECRET: "prod-secret",
};
test("auth E2E explicitly separates staging addresses and secrets", () => {
  const env = stagingEnvironment(testEnv);
  assert.equal(env.DATABASE_URL, testEnv.EW_TEST_DATABASE_URL);
  assert.equal(env.DATABASE_URL_UNPOOLED, testEnv.EW_TEST_DATABASE_URL);
  assert.equal(env.NEON_AUTH_BASE_URL, testEnv.EW_TEST_NEON_AUTH_BASE_URL);
  assert.notEqual(env.CREDENTIALS_ENCRYPTION_KEY, testEnv.CREDENTIALS_ENCRYPTION_KEY);
  assert.notEqual(env.CRON_SECRET, testEnv.CRON_SECRET);
});

test("auth E2E rejects missing confirmation and duplicate known live endpoint hosts", () => {
  assert.throws(() => stagingEnvironment({ ...testEnv, EW_TEST_CONFIRM_STAGING: "" }));
  assert.throws(() => stagingEnvironment({ ...testEnv, EW_TEST_DATABASE_URL: testEnv.DATABASE_URL }));
  assert.throws(() => stagingEnvironment(testEnv, [{ DATABASE_URL: "postgres://user:fake@staging-pooler.invalid:5432/neondb" }]));
  assert.throws(() => stagingEnvironment({ ...testEnv, EW_TEST_NEON_AUTH_JWKS_URL: "https://another.invalid" }));
  assert.throws(() => stagingEnvironment({ ...testEnv, EW_TEST_DATABASE_URL: "postgres://user:fake@staging.invalid:5432/staging?host=production.invalid" }));
});
