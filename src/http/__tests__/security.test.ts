import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => {
  const clientQuery = vi.fn();
  const release = vi.fn();
  const poolQuery = vi.fn();
  const authUser = { userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email: "admin@example.com" };
  return {
    authUser, clientQuery, release, poolQuery,
    pool: { query: poolQuery, connect: vi.fn(async () => ({ query: clientQuery, release })) },
    collect: vi.fn(), dbHealth: vi.fn(), withUserRls: vi.fn(async (_actor: string, cb: (client: unknown) => unknown) => cb({ query: clientQuery })),
  };
});

vi.mock("../../env.js", () => ({ PORT: 3000 }));
vi.mock("../../auth.js", () => ({
  authBaseUrl: "https://not-production.invalid",
  authClient: { signUp: { email: vi.fn() } },
  verifyBearerToken: async () => ({ sub: mocked.authUser.userId, email: mocked.authUser.email }),
}));
vi.mock("../../db.js", () => ({
  pool: mocked.pool,
  checkDbHealth: mocked.dbHealth,
  getAuthUserById: async () => null,
  withUserRls: mocked.withUserRls,
}));
vi.mock("../../services/collect-lock.js", () => ({ runCollectorWithLock: mocked.collect }));
vi.mock("../../services/secrets.js", () => ({
  encryptCredentialPayload: () => "ciphertext",
  decryptCredentialPayload: () => ({}),
}));

import { createServer } from "../../http-app.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const CUSTOMER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PLANT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  vi.clearAllMocks();
  mocked.poolQuery.mockReset();
  mocked.clientQuery.mockReset();
  mocked.collect.mockReset();
  mocked.dbHealth.mockReset();
  mocked.clientQuery.mockImplementation(async (sql: string) => {
    if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
    throw new Error(`Unexpected SQL ${sql}`);
  });
});
function request(path: string, method = "GET", body?: unknown) {
  return fetch(base + path, {
    method, headers: { authorization: "Bearer mock-token", "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
function statementCalls() { return mocked.clientQuery.mock.calls.map(([sql]) => String(sql)); }

describe("HTTP security regressions (mock DB + real local request)", () => {
  it("denies editing another tenant's customer before any identity or link mutation", async () => {
    mocked.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("role = 'admin' FOR SHARE")) return { rows: [{ tenant_id: A }] };
      if (sql.includes("role = 'cliente' FOR UPDATE")) return { rows: [] };
      return { rows: [] };
    });
    const response = await request(`/api/customers/${CUSTOMER}`, "PATCH", { tenantId: A, name: "Invalid", email: "someone@example.com" });
    expect(response.status).toBe(404);
    expect(statementCalls()).toContain("ROLLBACK");
    expect(statementCalls().some(sql => /UPDATE neon_auth|DELETE FROM monitor\.plant_customers/.test(sql))).toBe(false);
    expect(mocked.release).toHaveBeenCalled();
  });

  it("validates foreign plants before unlinking a customer's existing plants", async () => {
    mocked.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("role = 'admin' FOR SHARE")) return { rows: [{ tenant_id: A }] };
      if (sql.includes("role = 'cliente' FOR UPDATE")) return { rows: [{ user_id: CUSTOMER }] };
      if (sql.includes("FROM monitor.plants WHERE tenant_id")) return { rows: [] };
      return { rows: [] };
    });
    const response = await request(`/api/customers/${CUSTOMER}`, "PATCH", { tenantId: A, plantIds: [PLANT] });
    expect(response.status).toBe(403);
    expect(statementCalls().some(sql => /DELETE FROM monitor\.plant_customers|INSERT INTO monitor\.plant_customers/.test(sql))).toBe(false);
    expect(statementCalls()).toContain("ROLLBACK");
  });

  it("denies cross-tenant plant links before remote customer identity creation", async () => {
    mocked.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("role = 'admin' FOR SHARE")) return { rows: [{ tenant_id: A }] };
      return { rows: [] };
    });
    const response = await request("/api/customers", "POST", {
      tenantId: A, name: "Client", email: "client@example.com", password: "valid-password", plantIds: [PLANT],
    });
    expect(response.status).toBe(403);
    expect(statementCalls()).toContain("ROLLBACK");
    expect(statementCalls().some(sql => /INSERT INTO/.test(sql))).toBe(false);
  });

  it("rejects deletion of a non-customer in the tenant before changing links", async () => {
    mocked.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("role = 'admin' FOR SHARE")) return { rows: [{ tenant_id: A }] };
      return { rows: [] };
    });
    const response = await request(`/api/customers/${CUSTOMER}?tenantId=${A}`, "DELETE");
    expect(response.status).toBe(404);
    expect(statementCalls().some(sql => sql.startsWith("DELETE"))).toBe(false);
  });

  it("denies manual collection for another tenant and rejects ambiguous scope", async () => {
    mocked.poolQuery.mockResolvedValueOnce({ rows: [] });
    expect((await request("/api/collect-now", "POST", { tenantId: B })).status).toBe(403);
    mocked.poolQuery.mockResolvedValueOnce({ rows: [{ tenant_id: A }, { tenant_id: B }] });
    expect((await request("/api/collect-now", "POST", {})).status).toBe(400);
    expect(mocked.collect).not.toHaveBeenCalled();
  });

  it("scopes allowed manual collection and redacts provider/account error details", async () => {
    mocked.poolQuery.mockResolvedValue({ rows: [{ tenant_id: A }] });
    mocked.collect.mockResolvedValue({
      durationMs: 12, accountsProcessed: 1, accountsSkippedByCadence: 0, accountsFailed: 1,
      readingsUpserted: 2, inverterReadingsUpserted: 1, dailyUpserted: 0, alertsOpened: 0, alertsResolved: 0,
      errors: [{ accountId: "other-private-account", message: "private secret" }], accountTimings: [{ accountId: B }],
    });
    const response = await request("/api/collect-now", "POST", { tenantId: A });
    expect(response.status).toBe(503);
    expect(mocked.collect).toHaveBeenCalledWith({ db: mocked.pool, force: false, tenantId: A });
    const data = await response.json();
    expect(data.readingsUpserted).toBe(2);
    expect(JSON.stringify(data)).not.toMatch(/private|accountTimings|other-private-account/);
  });

  it("rejects non-boolean force without dispatching the collector", async () => {
    mocked.poolQuery.mockResolvedValue({ rows: [{ tenant_id: A }] });
    const response = await request("/api/collect-now", "POST", { tenantId: A, force: "false" });
    expect(response.status).toBe(400);
    expect(mocked.collect).not.toHaveBeenCalled();
  });

  it("blocks unapproved provider URLs before credential or DB writes", async () => {
    const response = await request("/api/integrations/credentials", "POST", {
      tenantId: A, provider: "foxess", label: "test", baseUrl: "https://169.254.169.254",
      credentials: { apiKey: "mock" },
    });
    expect(response.status).toBe(400);
    expect(mocked.pool.connect).not.toHaveBeenCalled();
  });

  it("rejects malformed/oversized JSON rather than converting it into a default operation", async () => {
    const broken = await fetch(base + "/api/collect-now", { method: "POST", body: "{broken", headers: { authorization: "Bearer x" } });
    expect(broken.status).toBe(400);
    const array = await request("/api/collect-now", "POST", []);
    expect(array.status).toBe(400);
    const oversized = await request("/api/collect-now", "POST", { extra: "x".repeat(140 * 1024) });
    expect(oversized.status).toBe(413);
    expect(mocked.collect).not.toHaveBeenCalled();
  });

  it("keeps local health useful without exposing database or authentication details", async () => {
    mocked.dbHealth.mockResolvedValue({ database: "private_db", dbUser: "private_service", serverTime: "x" });
    const response = await request("/health");
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.status).toBe("ok");
    expect(data).toHaveProperty("version");
    expect(data).toHaveProperty("commit");
    expect(JSON.stringify(data)).not.toMatch(/private_db|private_service|jwksUrl/);
  });

  it("redacts unexpected database errors but emits a request identifier", async () => {
    mocked.poolQuery.mockRejectedValue(new Error("password=some-secret; internal table"));
    const response = await request("/api/collect-now", "POST", { tenantId: A });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Erro interno. Tente novamente.", requestId: response.headers.get("x-request-id") });
  });

  it("validates tenant alert mode generation and notification flags", async () => {
    mocked.poolQuery.mockResolvedValue({ rows: [{ tenant_id: A }] });
    expect((await request("/api/alert-mode", "PUT", { tenantId: A, generationEnabled: false, notificationsEnabled: true })).status).toBe(400);
    expect(mocked.pool.connect).not.toHaveBeenCalled();
    mocked.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("role = 'admin' FOR SHARE")) return { rows: [{ tenant_id: A }] };
      if (sql.includes("supported")) return { rows: [{ supported: true, generation_enabled: true, notifications_enabled: true }] };
      return { rows: [] };
    });
    const response = await request("/api/alert-mode", "PUT", { tenantId: A, generationEnabled: true, notificationsEnabled: false });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tenantId: A, generationEnabled: true, notificationsEnabled: false });
    expect(statementCalls()).toContain("COMMIT");
    expect(statementCalls().some(sql => sql.includes("INSERT INTO monitor.alert_mode_audit"))).toBe(true);
  });
});
