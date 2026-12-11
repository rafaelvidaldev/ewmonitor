import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { pool } from "./db.js";
import { authBaseUrl } from "./auth.js";

const TEST_PORT = 3456;
const APP_URL = `http://127.0.0.1:${TEST_PORT}`;

async function waitForServer(url: string, timeoutMs = 10000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not become ready at ${url} within ${timeoutMs}ms`);
}

function extractCookies(headers: Headers): string {
  const getSetCookie = (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const rawCookies = getSetCookie ? getSetCookie.call(headers) : [];
  if (rawCookies.length === 0) {
    const single = headers.get("set-cookie");
    if (single) rawCookies.push(single);
  }
  return rawCookies.map((c) => c.split(";")[0]).join("; ");
}

async function run(): Promise<void> {
  const child = spawn(process.execPath, ["dist/src/http-app.js"], {
    env: { ...process.env, PORT: String(TEST_PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });

  child.stdout.on("data", (d) => process.stdout.write(`[server] ${d}`));
  child.stderr.on("data", (d) => process.stderr.write(`[server:err] ${d}`));

  const testEmail = `e2e-${crypto.randomBytes(6).toString("hex")}@example.com`;
  const testPassword = `Ew!${crypto.randomBytes(12).toString("hex")}`;
  let createdUserId: string | null = null;

  try {
    await waitForServer(APP_URL);

    // 1. Test Lakebase Postgres via /health
    const healthRes = await fetch(`${APP_URL}/health`);
    const healthBody = (await healthRes.json()) as {
      status: string;
      services: { postgres: { database: string; dbUser: string; serverTime: string } };
    };
    if (healthRes.status !== 200 || healthBody.status !== "ok") {
      throw new Error(`Health check failed: ${JSON.stringify(healthBody)}`);
    }
    console.log("PASS 1/5: GET /health (Lakebase Postgres connected):", healthBody.services.postgres);

    // 2. Test protected route rejects unauthenticated access
    const unauthRes = await fetch(`${APP_URL}/me`);
    if (unauthRes.status !== 401) {
      throw new Error(`Expected 401 for unauthenticated /me, got ${unauthRes.status}`);
    }
    console.log("PASS 2/5: GET /me without token returned 401 Unauthorized");

    // 3. Sign up against Neon Auth
    const signUpRes = await fetch(`${authBaseUrl}/sign-up/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: APP_URL,
      },
      body: JSON.stringify({
        email: testEmail,
        password: testPassword,
        name: "E2E Test User",
      }),
    });
    const signUpJson = (await signUpRes.json()) as { user?: { id: string; email: string } };
    if (!signUpRes.ok || !signUpJson.user?.id) {
      throw new Error(`Sign-up failed (${signUpRes.status}): ${JSON.stringify(signUpJson)}`);
    }
    createdUserId = signUpJson.user.id;
    console.log("PASS 3/5: Neon Auth sign-up succeeded for user id:", createdUserId);

    // 4. Sign in and obtain Bearer JWT via Neon Auth /token
    const signInRes = await fetch(`${authBaseUrl}/sign-in/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: APP_URL,
      },
      body: JSON.stringify({
        email: testEmail,
        password: testPassword,
      }),
    });
    if (!signInRes.ok) {
      throw new Error(`Sign-in failed (${signInRes.status}): ${await signInRes.text()}`);
    }
    const cookieHeader = extractCookies(signInRes.headers);
    const tokenRes = await fetch(`${authBaseUrl}/token`, {
      method: "GET",
      headers: {
        cookie: cookieHeader,
        origin: APP_URL,
      },
    });
    const tokenJson = (await tokenRes.json()) as { token?: string };
    if (!tokenRes.ok || !tokenJson.token) {
      throw new Error(`JWT token fetch failed (${tokenRes.status}): ${JSON.stringify(tokenJson)}`);
    }
    console.log("PASS 4/5: Neon Auth sign-in + JWT minted via /token");

    // 5. Call protected GET /me with Bearer JWT -> verifies JWKS + reads user from neon_auth."user" in Postgres
    const meRes = await fetch(`${APP_URL}/me`, {
      headers: {
        authorization: `Bearer ${tokenJson.token}`,
      },
    });
    const meJson = (await meRes.json()) as {
      authenticated?: boolean;
      sub?: string;
      user?: { id: string; email: string };
    };
    if (meRes.status !== 200 || !meJson.authenticated || meJson.user?.id !== createdUserId) {
      throw new Error(`Protected /me failed (${meRes.status}): ${JSON.stringify(meJson)}`);
    }
    console.log("PASS 5/5: GET /me verified JWT via JWKS and queried neon_auth.\"user\" in Postgres:", meJson.user);

    // Sign out
    await fetch(`${authBaseUrl}/sign-out`, {
      method: "POST",
      headers: {
        cookie: cookieHeader,
        origin: APP_URL,
      },
    });
  } finally {
    // Clean up temporary E2E user from neon_auth."user" so production stays clean
    if (createdUserId) {
      await pool.query('DELETE FROM neon_auth."user" WHERE id = $1', [createdUserId]);
      console.log("CLEANUP: Removed temporary E2E test user:", createdUserId);
    }
    child.kill();
    await pool.end();
  }
}

run().catch((err) => {
  console.error("E2E verification failed:", err);
  process.exit(1);
});
