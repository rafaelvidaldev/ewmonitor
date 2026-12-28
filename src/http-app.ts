import { resolvePlantCapabilities } from "./domain/plant-capabilities.js";
import { telemetryContractV2 } from "./domain/telemetry-contract.js";
import { deviceElectricalSnapshot } from "./domain/electrical-phase.js";
import http from "node:http";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { PORT } from "./env.js";
import { checkDbHealth, getAuthUserById, pool, withUserRls } from "./db.js";
import {
  authBaseUrl,
  authClient,
  verifyBearerToken,
} from "./auth.js";
import {
  mergeAlertParams,
  type PartialAlertRuleParams,
} from "./domain/alerts/params.js";
import type { ProviderKind } from "./domain/types.js";
import { runCollectorWithLock } from "./services/collect-lock.js";
import { createProviderAdapter } from "./services/provider-factory.js";
import { isSupportedProvider, validateProviderBaseUrl } from "./services/provider-egress.js";
import {
  HttpError, readJsonBody, parseUuid, parseUuidList, parseBoolean, parseRecord,
  boundedText, parseEmail, parsePassword, ownerTransaction, tenantScope,
  assertTenantAdmin, assertTenantCustomer, assertTenantPlants,
} from "./http/security.js";
import {
  parseAlertMode, parseAlertParams, parseAlertType, parsePlantConfig,
  parseProviderCredentials, parseQuietTime, parseTariff,
} from "./http/validation.js";
import {
  decryptCredentialPayload,
  encryptCredentialPayload,
} from "./services/secrets.js";

// Distributed + in-process lock lives in ./services/collect-lock.ts

const DEFAULT_ALLOWED_ORIGINS = [
  "https://ewmonitor-nu.vercel.app",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:8081",
];

function isAllowedOrigin(origin: string): boolean {
  const extra = (process.env.CORS_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const deploymentOrigins = [
    process.env.APP_ORIGIN,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined,
  ].filter((value): value is string => Boolean(value));
  return [...DEFAULT_ALLOWED_ORIGINS, ...deploymentOrigins, ...extra].includes(origin);
}

function setCorsHeaders(res: http.ServerResponse, origin?: string): void {
  // Only reflect explicitly allowed origins (never an arbitrary Origin with credentials).
  // Requests without Origin (mobile app, server-to-server cron) are unaffected by CORS.
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("access-control-allow-credentials", "true");
  }
  res.setHeader("vary", "Origin");
  res.setHeader(
    "access-control-allow-methods",
    "GET, POST, PUT, PATCH, DELETE, OPTIONS"
  );
  res.setHeader(
    "access-control-allow-headers",
    "content-type, authorization, x-cron-secret, x-neon-session"
  );
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  body: unknown,
  origin?: string
): void {
  setCorsHeaders(res, origin);
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function authenticateRequest(
  req: http.IncomingMessage
): Promise<{ userId: string; email: string | null } | null> {
  const header = req.headers.authorization ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return null;

  try {
    const payload = await verifyBearerToken(match[1]);
    const userId = parseUuid(payload.sub, "userId");
    return {
      userId,
      email: typeof payload.email === "string" ? payload.email : null,
    };
  } catch {
    return null;
  }
}

async function requireTenantAdmin(
  userId: string,
  tenantId: string
): Promise<boolean> {
  const res = await pool.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM monitor.members
       WHERE tenant_id = $1 AND user_id = $2 AND role = 'admin'
     ) AS ok`,
    [tenantId, userId]
  );
  return Boolean(res.rows[0]?.ok);
}

async function applyPlantConfigForCustomer(
  client: PoolClient,
  tenantId: string,
  plantIds: string[],
  rawConfig: unknown
): Promise<void> {
  if (plantIds.length === 0 || !rawConfig || typeof rawConfig !== "object") {
    return;
  }
  if (plantIds.length !== 1) return; // configuration is per plant, not per customer portfolio
  const cfg = rawConfig as Record<string, unknown>;
  const prop =
    cfg.propertyType === "casa" ||
    cfg.propertyType === "solo" ||
    cfg.propertyType === "galpao"
      ? cfg.propertyType
      : null;
  const sys =
    cfg.systemType === "on_grid" ||
    cfg.systemType === "hybrid" ||
    cfg.systemType === "micro"
      ? cfg.systemType
      : null;
  const hasMeterProvided = "hasMeter" in cfg;
  const hasMeter =
    typeof cfg.hasMeter === "boolean" ? cfg.hasMeter : null;

  if (!prop && !sys && !hasMeterProvided) return;

  await client.query(
    `UPDATE monitor.plants
     SET
       property_type = COALESCE($3::text, property_type),
       system_type = COALESCE($4::text, system_type),
       kind = CASE
         WHEN $4::text = 'hybrid' THEN 'hybrid'
         WHEN $4::text IN ('on_grid', 'micro') THEN 'on_grid'
         ELSE kind
       END,
       has_battery = CASE
         WHEN $4::text = 'hybrid' THEN true
         WHEN $4::text IN ('on_grid', 'micro') THEN false
         ELSE has_battery
       END,
       has_meter = CASE
         WHEN $5::boolean THEN $6::boolean
         ELSE has_meter
       END
     WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
    [tenantId, plantIds, prop, sys, hasMeterProvided, hasMeter]
  );
}

/** provider_accounts RLS is admin-only. Project just the manufacturer type for already
 * authorized plant IDs; never expose base URLs, provider secrets or other account fields.
 * This query runs after the RLS transaction so it cannot exhaust the pool by nesting it. */
async function authorizedPlantProviders(actorId: string, plantIds: string[]): Promise<Map<string, string>> {
  if (!plantIds.length) return new Map();
  const result = await pool.query<{ id: string; provider: string }>(
    `SELECT p.id, a.provider FROM monitor.plants p
     JOIN monitor.provider_accounts a ON a.id = p.provider_account_id AND a.tenant_id = p.tenant_id
     JOIN monitor.members m ON m.tenant_id = p.tenant_id AND m.user_id = $1
     WHERE p.id = ANY($2::uuid[]) AND (
       m.role IN ('admin', 'tecnico') OR (m.role = 'cliente' AND EXISTS (
         SELECT 1 FROM monitor.plant_customers pc WHERE pc.plant_id = p.id AND pc.user_id = m.user_id
       ))
     )`, [actorId, plantIds]);
  return new Map(result.rows.map(r => [r.id, r.provider]));
}

export async function handleRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<void> {
  const method = req.method ?? "GET";
  const origin = req.headers.origin;
  const requestId = randomUUID();
  res.setHeader("x-request-id", requestId);
  const isHttps = String(req.headers["x-forwarded-proto"] ?? "http") === "https"
    || process.env.NODE_ENV === "production";
  try {
      const url = new URL(req.url ?? "/", "http://request.invalid");
      if (origin && !isAllowedOrigin(origin)) throw new HttpError(403, "Origem não autorizada.");
      if (method === "OPTIONS") {
        setCorsHeaders(res, origin);
        res.writeHead(204);
        res.end();
        return;
      }
      // ------------------------------------------------------------------
      // Public health & auth proxy routes
      // ------------------------------------------------------------------
      if (method === "GET" && url.pathname === "/health") {
        let healthy = true;
        try { await checkDbHealth(); } catch { healthy = false; }
        sendJson(res, healthy ? 200 : 503, {
          status: healthy ? "ok" : "unavailable",
          version: process.env.EWMONITOR_VERSION || process.env.npm_package_version || "0.1.0",
          commit: process.env.VERCEL_GIT_COMMIT_SHA || process.env.EWMONITOR_BUILD_SHA || null,
          services: { postgres: { status: healthy ? "ok" : "unavailable" } },
        }, origin);
        return;
      }

      if (method === "POST" && url.pathname === "/auth/sign-up") {
        const body = await readJsonBody(req);
        const result = await authClient.signUp.email({
          email: parseEmail(body.email),
          password: parsePassword(body.password),
          name: boundedText(body.name, "Nome", 120),
        });
        if (result.error) {
          sendJson(res, 400, { error: "Não foi possível criar a conta." }, origin);
          return;
        }
        sendJson(res, 201, { data: result.data }, origin);
        return;
      }

      if (method === "POST" && url.pathname === "/auth/sign-in") {
        const body = await readJsonBody(req);
        const authOrigin =
          origin ?? process.env.APP_ORIGIN ?? "https://ewmonitor-nu.vercel.app";
        const signInRes = await fetch(`${authBaseUrl}/sign-in/email`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: authOrigin,
          },
          signal: AbortSignal.timeout(15000),
          body: JSON.stringify({
            email: parseEmail(body.email),
            password: typeof body.password === "string" && body.password.length > 0 && body.password.length <= 256 ? body.password : (() => { throw new HttpError(400, "Senha inválida."); })(),
          }),
        });
        const signInJson = (await signInRes.json().catch(() => ({}))) as Record<
          string,
          unknown
        >;
        if (!signInRes.ok) {
          sendJson(res, 401, { error: "E-mail ou senha inválidos." }, origin);
          return;
        }

        // Mint short-lived JWT so web/mobile clients can call Bearer APIs directly
        const getSetCookie = (
          signInRes.headers as unknown as { getSetCookie?: () => string[] }
        ).getSetCookie;
        const cookies = (getSetCookie ? getSetCookie.call(signInRes.headers) : [])
          .map((c) => c.split(";")[0])
          .join("; ");

        let token: string | null = null;
        let sessionToken: string | null = null;
        if (cookies) {
          const tokRes = await fetch(`${authBaseUrl}/token`, {
            method: "GET",
            signal: AbortSignal.timeout(15000),
            headers: {
              cookie: cookies,
              origin: authOrigin,
            },
          });
          if (tokRes.ok) {
            const tokJson = (await tokRes.json()) as { token?: string };
            token = tokJson.token ?? null;
          }
          // Store Neon Auth session cookies in an HttpOnly cookie (web) and return
          // sessionToken for native mobile SecureStore so /auth/refresh works seamlessly.
          sessionToken = Buffer.from(cookies, "utf8").toString("base64url");
          res.setHeader(
            "set-cookie",
            `ew_neon_session=${sessionToken}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${
              isHttps ? "; Secure" : ""
            }`
          );
        }

        // The web client uses the HttpOnly cookie. Return the refresh credential only
        // to non-browser/native clients; never include the raw authentication response.
        const authUser = typeof signInJson.user === "object" && signInJson.user !== null
          ? signInJson.user as Record<string, unknown> : null;
        const data = { user: authUser ? { id: authUser.id, email: authUser.email, name: authUser.name } : null };
        sendJson(res, 200, { data, token, sessionToken: origin ? null : sessionToken }, origin);
        return;
      }

      if (method === "POST" && url.pathname === "/auth/refresh") {
        const rawCookie = req.headers.cookie ?? "";
        const cookieMatch = /(?:^|;\s*)ew_neon_session=([^;]+)/.exec(rawCookie);
        const headerSession =
          typeof req.headers["x-neon-session"] === "string"
            ? req.headers["x-neon-session"].trim()
            : "";
        const encoded = cookieMatch?.[1] ?? headerSession;
        if (!encoded || encoded.length > 12000 || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
          sendJson(res, 401, { error: "Session expired" }, origin);
          return;
        }
        const authOrigin =
          origin ?? process.env.APP_ORIGIN ?? "https://ewmonitor-nu.vercel.app";
        const neonCookies = Buffer.from(encoded, "base64url").toString("utf8");
        if (!neonCookies || /[\x00-\x1f\x7f]/.test(neonCookies)) throw new HttpError(401, "Sessão expirada.");
        const tokRes = await fetch(`${authBaseUrl}/token`, {
          method: "GET",
          signal: AbortSignal.timeout(15000),
          headers: {
            cookie: neonCookies,
            origin: authOrigin,
          },
        });
        if (!tokRes.ok) {
          sendJson(res, 401, { error: "Session expired" }, origin);
          return;
        }
        const tokJson = (await tokRes.json()) as { token?: string };
        if (!tokJson.token) {
          sendJson(res, 401, { error: "Session expired" }, origin);
          return;
        }
        sendJson(res, 200, { token: tokJson.token }, origin);
        return;
      }

      if (method === "POST" && url.pathname === "/auth/sign-out") {
        res.setHeader(
          "set-cookie",
          "ew_neon_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"
        );
        sendJson(res, 200, { ok: true }, origin);
        return;
      }

      // ------------------------------------------------------------------
      // Scheduled jobs (protected by CRON_SECRET via x-cron-secret or Bearer)
      // Supports both POST (external cron) and GET (Vercel Cron)
      // ------------------------------------------------------------------
      if (
        (method === "POST" || method === "GET") &&
        (url.pathname === "/api/jobs/collect" ||
          url.pathname === "/api/jobs/purge")
      ) {
        const expected = process.env.CRON_SECRET;
        const headerSecret = req.headers["x-cron-secret"];
        const authHeader = req.headers.authorization;
        const bearerSecret =
          typeof authHeader === "string" && authHeader.startsWith("Bearer ")
            ? authHeader.slice(7).trim()
            : null;
        if (
          !expected ||
          (headerSecret !== expected && bearerSecret !== expected)
        ) {
          sendJson(res, 401, { error: "Unauthorized job trigger" }, origin);
          return;
        }

        if (url.pathname === "/api/jobs/collect") {
          const force = url.searchParams.get("force") === "1";
          const summary = await runCollectorWithLock({ db: pool, force });
          sendJson(res, summary.accountsFailed > 0 ? 503 : 200, summary, origin);
          return;
        }

        const purgeRes = await pool.query<{ deleted: string }>(
          "SELECT monitor.purge_old_readings(interval '90 days') AS deleted"
        );
        sendJson(
          res,
          200,
          { deletedReadings: Number(purgeRes.rows[0]?.deleted ?? 0) },
          origin
        );
        return;
      }

      // ------------------------------------------------------------------
      // Authenticated routes (Bearer JWT via Neon Auth JWKS + Postgres RLS)
      // ------------------------------------------------------------------
      const auth = await authenticateRequest(req);
      if (!auth) {
        sendJson(
          res,
          401,
          { error: "Unauthorized: valid Bearer token required" },
          origin
        );
        return;
      }

      if (method === "GET" && (url.pathname === "/me" || url.pathname === "/api/me")) {
        const dbUser = await getAuthUserById(auth.userId);
        const memberships = await withUserRls(auth.userId, async (client) => {
          const r = await client.query(
            `SELECT m.tenant_id, m.role, t.name AS tenant_name, t.slug AS tenant_slug
             FROM monitor.members m
             JOIN monitor.tenants t ON t.id = m.tenant_id
             WHERE m.user_id = $1
             ORDER BY m.tenant_id`, [auth.userId]
          );
          return r.rows;
        });

        sendJson(
          res,
          200,
          {
            authenticated: true,
            sub: auth.userId,
            email: auth.email ?? dbUser?.email ?? null,
            user: dbUser,
            memberships,
          },
          origin
        );
        return;
      }

      // GET /api/plants — RLS returns only linked plants (cliente) or tenant plants (staff)
      if (method === "GET" && url.pathname === "/api/plants") {
        const plants = await withUserRls(auth.userId, async (client) => {
          const r = await client.query(
            `SELECT p.id, p.tenant_id, p.provider_account_id, p.provider_plant_id,
                    p.name, p.kwp, p.kind, p.has_battery, p.property_type, p.system_type, p.has_meter,
                    p.city, p.timezone, p.active,
                    to_jsonb(p)->>'export_mode' AS export_mode,
                    (to_jsonb(p) ? 'export_mode') AS export_config_supported,
                    EXISTS (SELECT 1 FROM monitor.devices d WHERE d.plant_id = p.id AND d.kind = 'battery') AS battery_detected,
                    EXISTS (SELECT 1 FROM monitor.devices d WHERE d.plant_id = p.id AND d.kind = 'meter') AS meter_detected,
                    EXISTS (SELECT 1 FROM monitor.devices d WHERE d.plant_id = p.id AND d.kind = 'inverter' AND d.model ~* '^(Hoymiles[[:space:]]+)?(HMS|HMT)-') AS micro_detected,
                    pa.provider,
                    lr.ts AS last_ts, lr.pv_w, lr.load_w, lr.grid_w, lr.battery_w,
                    lr.battery_soc, lr.grid_voltage_v, lr.grid_status, lr.work_mode,
                    lr.raw->>'_ew_timestamp_source' AS timestamp_source,
                    lr.raw->>'_ew_received_at' AS received_at,
                    COALESCE(
                      CASE WHEN (lr.ts AT TIME ZONE p.timezone)::date = (now() AT TIME ZONE p.timezone)::date
                        THEN CASE WHEN lr.raw->'station'->'dataItemMap'->>'day_power' ~ '^[+-]?[0-9]{1,16}([.][0-9]{1,12})?$' THEN (lr.raw->'station'->'dataItemMap'->>'day_power')::numeric END END,
                      CASE WHEN (lr.ts AT TIME ZONE p.timezone)::date = (now() AT TIME ZONE p.timezone)::date
                        THEN CASE WHEN lr.raw->'dataItemMap'->>'day_power' ~ '^[+-]?[0-9]{1,16}([.][0-9]{1,12})?$' THEN (lr.raw->'dataItemMap'->>'day_power')::numeric END END,
                      ed.generated_kwh
                    ) AS today_kwh,
                    COALESCE(
                      CASE WHEN lr.raw->'station'->'dataItemMap'->>'month_power' ~ '^[+-]?[0-9]{1,16}([.][0-9]{1,12})?$' THEN (lr.raw->'station'->'dataItemMap'->>'month_power')::numeric END,
                      CASE WHEN lr.raw->'dataItemMap'->>'month_power' ~ '^[+-]?[0-9]{1,16}([.][0-9]{1,12})?$' THEN (lr.raw->'dataItemMap'->>'month_power')::numeric END
                    ) AS month_kwh,
                    COALESCE(
                      CASE WHEN lr.raw->'station'->'dataItemMap'->>'total_power' ~ '^[+-]?[0-9]{1,16}([.][0-9]{1,12})?$' THEN (lr.raw->'station'->'dataItemMap'->>'total_power')::numeric END,
                      CASE WHEN lr.raw->'dataItemMap'->>'total_power' ~ '^[+-]?[0-9]{1,16}([.][0-9]{1,12})?$' THEN (lr.raw->'dataItemMap'->>'total_power')::numeric END
                    ) AS total_kwh,
                    (SELECT count(*)::int FROM monitor.devices d WHERE d.plant_id = p.id) AS device_count,
                    (SELECT count(*)::int FROM monitor.alerts a WHERE a.plant_id = p.id AND a.status <> 'resolvido') AS open_alert_count,
                    EXISTS (
                      SELECT 1 FROM monitor.alerts a
                      WHERE a.plant_id = p.id AND a.status <> 'resolvido' AND a.severity = 'alta'
                    ) AS has_critical_alert
             FROM monitor.plants p
             LEFT JOIN monitor.provider_accounts pa ON pa.id = p.provider_account_id
             LEFT JOIN LATERAL (
               SELECT ts, pv_w, load_w, grid_w, battery_w, battery_soc, grid_voltage_v, grid_status, work_mode, raw
               FROM monitor.readings
               WHERE plant_id = p.id
               ORDER BY ts DESC
               LIMIT 1
             ) lr ON true
             LEFT JOIN monitor.energy_daily ed
               ON ed.plant_id = p.id
              AND ed.day = (now() AT TIME ZONE COALESCE(p.timezone, 'America/Sao_Paulo'))::date
             ORDER BY p.name ASC`
          );
          return r.rows;
        });
        const fallbackProviders = await authorizedPlantProviders(auth.userId, plants.filter(p => !p.provider).map(p => p.id));
        const plantPayload = plants.map(p => {
          const provider = p.provider ?? fallbackProviders.get(p.id) ?? null;
          const row = { ...p, provider };
          const capabilities = resolvePlantCapabilities(row);
          return { ...row, kind: capabilities.hasBattery ? "hybrid" : "on_grid",
            has_battery: capabilities.hasBattery, capabilities, telemetry: telemetryContractV2(row) };
        });
        sendJson(res, 200, { plants: plantPayload }, origin);
        return;
      }

      // Lightweight read-only polling for a single authorized plant. Never invokes manufacturer APIs.
      const liveMatch = /^\/api\/plants\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/live$/i.exec(url.pathname);
      if (method === "GET" && liveMatch) {
        const live = await withUserRls(auth.userId, async (client) => {
          const result = await client.query(
            `SELECT p.id, pa.provider, lr.ts AS last_ts, lr.pv_w, lr.load_w, lr.grid_w, lr.battery_w,
                    lr.battery_soc, lr.grid_voltage_v, lr.grid_status, lr.work_mode,
                    lr.raw->>'_ew_timestamp_source' AS timestamp_source,
                    lr.raw->>'_ew_received_at' AS received_at
             FROM monitor.plants p
             LEFT JOIN monitor.provider_accounts pa ON pa.id = p.provider_account_id
             LEFT JOIN LATERAL (
               SELECT ts, pv_w, load_w, grid_w, battery_w, battery_soc, grid_voltage_v, grid_status, work_mode, raw
               FROM monitor.readings WHERE plant_id = p.id ORDER BY ts DESC LIMIT 1
             ) lr ON true
             WHERE p.id = $1 AND p.active = true`, [liveMatch[1]]
          );
          return result.rows[0] ?? null;
        });
        if (!live) { sendJson(res, 404, { error: "Usina não encontrada." }, origin); return; }
        const provider = live.provider ?? (await authorizedPlantProviders(auth.userId, [live.id])).get(live.id) ?? null;
        const row = { ...live, provider };
        sendJson(res, 200, { plant: { ...row, telemetry: telemetryContractV2(row) } }, origin);
        return;
      }

      // GET /api/plants/:id?range=day|week|month — plant detail + devices + MPPT configs + inverter readings + prev day + daily energy + alerts
      const plantDetailMatch = /^\/api\/plants\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
        url.pathname
      );
      if (method === "GET" && plantDetailMatch) {
        const plantId = plantDetailMatch[1];
        const range = url.searchParams.get("range") ?? "day";
        if (!["day", "week", "month"].includes(range)) throw new HttpError(400, "Período inválido.");
        const intervalSql =
          range === "month"
            ? "30 days"
            : range === "week"
              ? "7 days"
              : "24 hours";

        const detail = await withUserRls(auth.userId, async (client) => {
          const plantRes = await client.query(
            `SELECT p.id, p.tenant_id, p.provider_account_id, p.provider_plant_id, p.name, p.kwp, p.kind, p.has_battery, p.city, p.timezone, p.active, p.property_type, p.system_type, p.has_meter,
                    to_jsonb(p)->>'export_mode' AS export_mode,
                    (to_jsonb(p) ? 'export_mode') AS export_config_supported,
                    pa.provider
             FROM monitor.plants p
             LEFT JOIN monitor.provider_accounts pa ON pa.id = p.provider_account_id
             WHERE p.id = $1`,
            [plantId]
          );
          if (plantRes.rows.length === 0) return null;

          const plantTz = String(plantRes.rows[0].timezone || "America/Sao_Paulo");
          const isDayRange = range === "day";

          const [
            devicesRes,
            mpptCfgRes,
            inverterReadingsRes,
            readingsRes,
            prevDayReadingsRes,
            latestRawRes,
            dailyRes,
            alertsRes,
            latestDeviceElectricalRes,
          ] = await Promise.all([
            client.query(
              `SELECT id, provider_device_id, kind, model, serial
               FROM monitor.devices
               WHERE plant_id = $1
               ORDER BY kind ASC, model ASC`,
              [plantId]
            ),
            client.query(
              `SELECT c.device_id, c.mppt_index, c.connected, c.label
               FROM monitor.device_mppt_config c
               JOIN monitor.devices d ON d.id = c.device_id
               WHERE d.plant_id = $1
               ORDER BY c.device_id, c.mppt_index ASC`,
              [plantId]
            ),
            isDayRange
              ? client.query(
                  `SELECT device_id, ts, ac_power_w, dc_power_w, temperature_c, efficiency_pct, grid_voltage_v, mppts
                   FROM (
                     SELECT device_id, ts, ac_power_w, dc_power_w, temperature_c, efficiency_pct, grid_voltage_v, mppts
                     FROM monitor.inverter_readings
                     WHERE plant_id = $1
                       AND ts >= (date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2)
                     ORDER BY ts DESC
                     LIMIT 2500
                   ) sub
                   ORDER BY ts ASC`,
                  [plantId, plantTz]
                )
              : client.query(
                  `SELECT device_id, ts, ac_power_w, dc_power_w, temperature_c, efficiency_pct, grid_voltage_v, mppts
                   FROM (
                     SELECT device_id, ts, ac_power_w, dc_power_w, temperature_c, efficiency_pct, grid_voltage_v, mppts
                     FROM monitor.inverter_readings
                     WHERE plant_id = $1 AND ts >= now() - $2::interval
                     ORDER BY ts DESC
                     LIMIT 2500
                   ) sub
                   ORDER BY ts ASC`,
                  [plantId, intervalSql]
                ),
            isDayRange
              ? client.query(
                  `SELECT ts, pv_w, load_w, grid_w, battery_w, battery_soc, grid_voltage_v, grid_status, work_mode
                   FROM monitor.readings
                   WHERE plant_id = $1
                     AND ts >= (date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2)
                   ORDER BY ts ASC`,
                  [plantId, plantTz]
                )
              : client.query(
                  `SELECT ts, pv_w, load_w, grid_w, battery_w, battery_soc, grid_voltage_v, grid_status, work_mode
                   FROM monitor.readings
                   WHERE plant_id = $1 AND ts >= now() - $2::interval
                   ORDER BY ts ASC`,
                  [plantId, intervalSql]
                ),
            isDayRange
              ? client.query(
                  `SELECT ts, pv_w
                   FROM monitor.readings
                   WHERE plant_id = $1
                     AND ts >= (date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2) - interval '1 day'
                     AND ts < (date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2)
                   ORDER BY ts ASC`,
                  [plantId, plantTz]
                )
              : Promise.resolve({ rows: [] }),
            client.query(
              `SELECT ts, pv_w, load_w, grid_w, battery_w, battery_soc, grid_voltage_v, grid_status, work_mode, raw FROM monitor.readings
               WHERE plant_id = $1
               ORDER BY ts DESC
               LIMIT 1`,
              [plantId]
            ),
            client.query(
              `SELECT day, generated_kwh, consumed_kwh, exported_kwh, imported_kwh
               FROM monitor.energy_daily
               WHERE plant_id = $1 AND day >= CURRENT_DATE - interval '35 days'
               ORDER BY day ASC`,
              [plantId]
            ),
            client.query(
              `SELECT id, type, severity, status, opened_at, resolved_at, data
               FROM monitor.alerts
               WHERE plant_id = $1
               ORDER BY opened_at DESC
               LIMIT 50`,
              [plantId]
            ),
            client.query<{device_id:string;ts:Date;raw:unknown}>(
              `SELECT d.id AS device_id, r.ts, r.raw
               FROM monitor.devices d
               JOIN LATERAL (
                 SELECT ts, raw FROM monitor.inverter_readings
                 WHERE device_id=d.id AND plant_id=$1
                 ORDER BY ts DESC LIMIT 1
               ) r ON true WHERE d.plant_id=$1 AND d.kind='inverter'`, [plantId]
            ),
          ]);

          const { raw: _latestRaw, ...latest } = latestRawRes.rows[0] ?? {};
          const capabilities = resolvePlantCapabilities({
            ...plantRes.rows[0], ...latest,
            battery_detected: devicesRes.rows.some((d) => d.kind === "battery"),
            meter_detected: devicesRes.rows.some((d) => d.kind === "meter"),
            micro_detected: devicesRes.rows.some((d) => d.kind === "inverter" && /^(Hoymiles\s+)?(HMS|HMT)-/i.test(d.model ?? "")),
          });
          return {
            plant: { ...plantRes.rows[0], has_battery: capabilities.hasBattery, capabilities },
            range,
            devices: devicesRes.rows,
            mpptConfigs: mpptCfgRes.rows,
            inverterReadings: inverterReadingsRes.rows,
            readings: readingsRes.rows,
            prevDayReadings: prevDayReadingsRes.rows,
            latestRaw: latestRawRes.rows[0]?.raw ?? null,
            latestReading: latestRawRes.rows.length ? latest : null,
            dailyEnergy: dailyRes.rows,
            alerts: alertsRes.rows,
            latestDeviceElectrical: latestDeviceElectricalRes.rows,
          };
        });

        if (!detail) {
          sendJson(res, 404, { error: "Plant not found" }, origin);
          return;
        }
        const provider = detail.plant.provider ?? (await authorizedPlantProviders(auth.userId, [detail.plant.id])).get(detail.plant.id) ?? null;
        const plant = { ...detail.plant, provider };
        const capabilities = resolvePlantCapabilities({
          ...plant, ...(detail.latestReading ?? {}),
          battery_detected: detail.devices.some(d => d.kind === "battery"),
          meter_detected: detail.devices.some(d => d.kind === "meter"),
          micro_detected: detail.devices.some(d => d.kind === "inverter" && /^(Hoymiles\s+)?(HMS|HMT)-/i.test(d.model ?? "")),
        });
        const latestReading = detail.latestReading ? {
          ...detail.latestReading,
          telemetry: telemetryContractV2({ ...detail.latestReading, provider, raw: detail.latestRaw }),
        } : null;
        // Only derived electrical quantities leave the API; device raw payloads stay server-side.
        const { latestDeviceElectrical, ...publicDetail } = detail;
        const deviceElectrical = latestDeviceElectrical.map(r => deviceElectricalSnapshot(r, provider))
          .filter(r => r.quantities.length > 0);
        sendJson(res, 200, { ...publicDetail, plant: { ...plant, has_battery: capabilities.hasBattery, capabilities },
          latestReading, telemetry: latestReading?.telemetry ?? null, deviceElectrical }, origin);
        return;
      }

      // Record a technician-confirmed export configuration. Never sends a command to an inverter.
      const exportMatch = /^\/api\/plants\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/export-mode$/i.exec(url.pathname);
      if (method === "PATCH" && exportMatch) {
        const body = await readJsonBody(req);
        const mode = body.exportMode;
        if (mode !== null && mode !== "zero_export" && mode !== "unrestricted" && mode !== "limited") {
          sendJson(res, 400, { error: "Informe um modo de exportação válido ou desconhecido (null)." }, origin);
          return;
        }
        await ownerTransaction(pool, async client => {
          const plant = (await client.query<{ tenant_id: string; supported: boolean }>(
            `SELECT p.tenant_id, (to_jsonb(p) ? 'export_mode') AS supported FROM monitor.plants p
             JOIN monitor.members m ON m.tenant_id = p.tenant_id AND m.user_id = $2 AND m.role = 'admin'
             WHERE p.id = $1 FOR UPDATE OF p FOR SHARE OF m`, [exportMatch[1], auth.userId])).rows[0];
          if (!plant) throw new HttpError(404, "Usina não encontrada.");
          if (!plant.supported) throw new HttpError(409, "Atualização do banco de dados necessária para configurar o modo de exportação.");
          await client.query("UPDATE monitor.plants SET export_mode = $2 WHERE id = $1 AND tenant_id = $3",
            [exportMatch[1], mode, plant.tenant_id]);
        });
        sendJson(res, 200, { ok: true, exportMode: mode }, origin);
        return;
      }

      // GET /api/alerts
      if (method === "GET" && url.pathname === "/api/alerts") {
        const alerts = await withUserRls(auth.userId, async (client) => {
          const r = await client.query(
            `SELECT a.id, a.tenant_id, a.plant_id, p.name AS plant_name, p.city AS plant_city,
                    a.type, a.severity, a.status, a.opened_at, a.resolved_at, a.data
             FROM monitor.alerts a
             LEFT JOIN monitor.plants p ON p.id = a.plant_id
             ORDER BY a.opened_at DESC
             LIMIT 100`
          );
          return r.rows;
        });
        sendJson(res, 200, { alerts }, origin);
        return;
      }

      // PATCH /api/alerts/:id (acknowledge / resolve — RLS enforces staff only)
      const alertPatchMatch = /^\/api\/alerts\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
        url.pathname
      );
      if (method === "PATCH" && alertPatchMatch) {
        const alertId = alertPatchMatch[1];
        const body = await readJsonBody(req);
        const nextStatus = String(body.status ?? "");
        if (nextStatus !== "reconhecido" && nextStatus !== "resolvido") {
          sendJson(
            res,
            400,
            { error: "status must be 'reconhecido' or 'resolvido'" },
            origin
          );
          return;
        }

        const updated = await withUserRls(auth.userId, async (client) => {
          const r = await client.query(
            `UPDATE monitor.alerts
             SET status = $2,
                 resolved_at = CASE WHEN $2 = 'resolvido' THEN now() ELSE resolved_at END
             WHERE id = $1
             RETURNING id, status, resolved_at`,
            [alertId, nextStatus]
          );
          return r.rows[0] ?? null;
        });

        if (!updated) {
          sendJson(
            res,
            404,
            { error: "Alert not found or permission denied" },
            origin
          );
          return;
        }
        sendJson(res, 200, { alert: updated }, origin);
        return;
      }

      // POST /api/push-tokens & DELETE /api/push-tokens (self-only via RLS)
      if (method === "POST" && url.pathname === "/api/push-tokens") {
        const body = await readJsonBody(req);
        const expoToken = boundedText(body.expoToken, "expoToken", 512);
        const platform = boundedText(body.platform ?? "unknown", "platform", 32);
        if (!/^(?:ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/.test(expoToken)) throw new HttpError(400, "Token de notificação inválido.");
        await ownerTransaction(pool, async client => {
          await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [expoToken]);
          await client.query("DELETE FROM monitor.push_tokens WHERE expo_token = $1 AND user_id <> $2", [expoToken, auth.userId]);
          await client.query(
            `INSERT INTO monitor.push_tokens (user_id, expo_token, platform, updated_at)
             VALUES ($1, $2, $3, now())
             ON CONFLICT (user_id, expo_token) DO UPDATE SET platform = EXCLUDED.platform, updated_at = now()`,
            [auth.userId, expoToken, platform]);
        });
        sendJson(res, 200, { ok: true }, origin);
        return;
      }
      if (method === "DELETE" && url.pathname === "/api/push-tokens") {
        const body = await readJsonBody(req);
        const expoToken = boundedText(body.expoToken, "expoToken", 512);
        await withUserRls(auth.userId, async client => {
          await client.query("DELETE FROM monitor.push_tokens WHERE user_id = $1 AND expo_token = $2", [auth.userId, expoToken]);
        });
        sendJson(res, 200, { ok: true }, origin);
        return;
      }

      // GET / PUT /api/alert-settings (self-only via RLS)
      if (method === "GET" && url.pathname === "/api/alert-settings") {
        const settings = await withUserRls(auth.userId, async (client) => {
          const r = await client.query(
            `SELECT type, enabled, quiet_start::text, quiet_end::text
             FROM monitor.alert_settings
             ORDER BY type ASC`
          );
          return r.rows;
        });
        sendJson(res, 200, { settings }, origin);
        return;
      }

      if (method === "PUT" && url.pathname === "/api/alert-settings") {
        const body = await readJsonBody(req);
        if (!Array.isArray(body.settings) || body.settings.length > 20) {
          throw new HttpError(400, "settings deve ser uma lista de até 20 itens.");
        }
        const items = body.settings.map(item => {
          const rec = parseRecord(item, "setting");
          return { type: parseAlertType(rec.type), enabled: parseBoolean(rec.enabled, "enabled"),
            quietStart: parseQuietTime(rec.quiet_start), quietEnd: parseQuietTime(rec.quiet_end) };
        });
        await withUserRls(auth.userId, async (client) => {
          for (const item of items) {
            await client.query(
              `INSERT INTO monitor.alert_settings (user_id, type, enabled, quiet_start, quiet_end)
               VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (user_id, type) DO UPDATE SET
                 enabled = EXCLUDED.enabled,
                 quiet_start = EXCLUDED.quiet_start,
                 quiet_end = EXCLUDED.quiet_end`,
              [auth.userId, item.type, item.enabled, item.quietStart, item.quietEnd]
            );
          }
        });
        sendJson(res, 200, { ok: true }, origin);
        return;
      }

      // ------------------------------------------------------------------
      // Admin-only Integrations & Management routes (never expose secrets!)
      // ------------------------------------------------------------------
      if (method === "GET" && url.pathname === "/api/integrations") {
        const accounts = await withUserRls(auth.userId, async (client) => {
          const r = await client.query(
            `SELECT pa.id, pa.tenant_id, pa.provider, pa.label, pa.base_url,
                    (pa.vault_secret_id IS NOT NULL) AS has_credentials,
                    pa.status, pa.last_ok_at, pa.last_error, pa.created_at,
                    (SELECT count(*)::int FROM monitor.plants p WHERE p.provider_account_id = pa.id) AS plant_count
             FROM monitor.provider_accounts pa
             ORDER BY pa.created_at DESC`
          );
          return r.rows;
        });
        sendJson(res, 200, { accounts }, origin);
        return;
      }

      // DELETE /api/integrations/:accountId — admin only, only when account has 0 linked plants
      const deleteAccMatch =
        /^\/api\/integrations\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(url.pathname);
      if (method === "DELETE" && deleteAccMatch) {
        const accountId = parseUuid(deleteAccMatch[1], "accountId");
        await ownerTransaction(pool, async client => {
          const account = (await client.query<{ id: string; tenant_id: string; vault_secret_id: string | null }>(
            `SELECT pa.id, pa.tenant_id, pa.vault_secret_id
             FROM monitor.provider_accounts pa JOIN monitor.members m
               ON m.tenant_id = pa.tenant_id AND m.user_id = $2 AND m.role = 'admin'
             WHERE pa.id = $1 FOR UPDATE OF pa FOR SHARE OF m`, [accountId, auth.userId])).rows[0];
          if (!account) throw new HttpError(404, "Integração não encontrada.");
          const linked = await client.query("SELECT 1 FROM monitor.plants WHERE provider_account_id = $1 LIMIT 1", [account.id]);
          if (linked.rows.length) throw new HttpError(409, "A integração possui usinas vinculadas e não pode ser removida.");
          await client.query("DELETE FROM monitor.provider_accounts WHERE id = $1 AND tenant_id = $2", [account.id, account.tenant_id]);
          if (account.vault_secret_id) await client.query(
            `DELETE FROM monitor.provider_secrets s WHERE id = $1
              AND NOT EXISTS (SELECT 1 FROM monitor.provider_accounts a WHERE a.vault_secret_id = s.id)`, [account.vault_secret_id]);
        });
        sendJson(res, 200, { ok: true }, origin);
        return;
      }

      // save-credential (admin only -> stores AES-256-GCM ciphertext in monitor.provider_secrets)
      if (
        method === "POST" &&
        url.pathname === "/api/integrations/credentials"
      ) {
        const body = await readJsonBody(req);
        const tenantId = parseUuid(body.tenantId, "tenantId");
        const provider = body.provider;
        if (!isSupportedProvider(provider)) throw new HttpError(400, "Fabricante não suportado.");
        const label = boundedText(body.label, "label", 120);
        let baseUrl: string | null;
        try { baseUrl = validateProviderBaseUrl(provider, body.baseUrl); }
        catch { throw new HttpError(400, "Informe uma URL HTTPS da API oficial do fabricante."); }
        const credentials = parseProviderCredentials(provider, body.credentials);

        const account = await ownerTransaction(pool, async client => {
          await assertTenantAdmin(client, auth.userId, tenantId);
          const encrypted = encryptCredentialPayload(credentials);
          const secret = await client.query<{ id: string }>(
            "INSERT INTO monitor.provider_secrets (encrypted_payload) VALUES ($1) RETURNING id", [encrypted]);
          const result = await client.query(
            `INSERT INTO monitor.provider_accounts
               (tenant_id, provider, label, base_url, vault_secret_id, status)
             VALUES ($1, $2, $3, $4, $5, 'ok')
             RETURNING id, tenant_id, provider, label, base_url, status, created_at`,
            [tenantId, provider, label, baseUrl, secret.rows[0].id]);
          return result.rows[0];
        });
        sendJson(res, 201, { account }, origin);
        return;
      }

      // test-connection (admin only)
      const testConnMatch =
        /^\/api\/integrations\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/test$/i.exec(url.pathname);
      if (method === "POST" && testConnMatch) {
        const accountId = testConnMatch[1];
        const accRes = await pool.query<{
          id: string;
          tenant_id: string;
          provider: ProviderKind;
          base_url: string | null;
          encrypted_payload: string | null;
        }>(
          `SELECT pa.id, pa.tenant_id, pa.provider, pa.base_url, ps.encrypted_payload
           FROM monitor.provider_accounts pa
           JOIN monitor.members m ON m.tenant_id = pa.tenant_id AND m.user_id = $2 AND m.role = 'admin'
           LEFT JOIN monitor.provider_secrets ps ON ps.id = pa.vault_secret_id
           WHERE pa.id = $1`,
          [accountId, auth.userId]
        );
        const acc = accRes.rows[0];
        if (!acc) {
          sendJson(res, 404, { error: "Provider account not found" }, origin);
          return;
        }
        if (!(await requireTenantAdmin(auth.userId, acc.tenant_id))) {
          sendJson(res, 403, { error: "Admin role required" }, origin);
          return;
        }
        if (!acc.encrypted_payload) {
          sendJson(res, 400, { error: "Account has no saved credentials" }, origin);
          return;
        }

        let ok = false;
        try {
          const decrypted = decryptCredentialPayload(acc.encrypted_payload);
          const adapter = createProviderAdapter(acc, decrypted);
          await adapter.testConnection();
          ok = true;
        } catch {
          console.error("[provider connection test failed]", requestId);
        }
        await ownerTransaction(pool, async client => {
          await assertTenantAdmin(client, auth.userId, acc.tenant_id);
          const existing = await client.query(
            "SELECT id FROM monitor.provider_accounts WHERE id = $1 AND tenant_id = $2 FOR SHARE", [acc.id, acc.tenant_id]);
          if (!existing.rows.length) throw new HttpError(404, "Integração não encontrada.");
          // A successful credential test is not a successful telemetry collection.
          await client.query(
            `INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, http_status, message)
             VALUES ($1, 'test-connection', $2, $3, $4)`, [acc.id, ok, ok ? 200 : null, ok ? "Connection OK" : "Falha de conexão com o fabricante."]);
        });
        sendJson(res, 200, ok ? { ok: true } : { ok: false, error: "Falha de conexão com o fabricante. Confira credenciais e disponibilidade." }, origin);
        return;
      }

      // sync-plants (admin only)
      const syncMatch =
        /^\/api\/integrations\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/sync-plants$/i.exec(
          url.pathname
        );
      if (method === "POST" && syncMatch) {
        const accountId = syncMatch[1];
        const accRes = await pool.query<{
          id: string;
          tenant_id: string;
          provider: ProviderKind;
          base_url: string | null;
          encrypted_payload: string | null;
        }>(
          `SELECT pa.id, pa.tenant_id, pa.provider, pa.base_url, ps.encrypted_payload
           FROM monitor.provider_accounts pa
           JOIN monitor.members m ON m.tenant_id = pa.tenant_id AND m.user_id = $2 AND m.role = 'admin'
           LEFT JOIN monitor.provider_secrets ps ON ps.id = pa.vault_secret_id
           WHERE pa.id = $1`,
          [accountId, auth.userId]
        );
        const acc = accRes.rows[0];
        if (!acc) {
          sendJson(res, 404, { error: "Provider account not found" }, origin);
          return;
        }
        if (!(await requireTenantAdmin(auth.userId, acc.tenant_id))) {
          sendJson(res, 403, { error: "Admin role required" }, origin);
          return;
        }
        if (!acc.encrypted_payload) {
          sendJson(res, 400, { error: "Account has no saved credentials" }, origin);
          return;
        }

        const decrypted = decryptCredentialPayload(acc.encrypted_payload);
        const adapter = createProviderAdapter(acc, decrypted);
        const plants = await adapter.listPlants();

        const upserted = await ownerTransaction(pool, async client => {
          await assertTenantAdmin(client, auth.userId, acc.tenant_id);
          const existing = await client.query(
            "SELECT id FROM monitor.provider_accounts WHERE id = $1 AND tenant_id = $2 FOR SHARE", [acc.id, acc.tenant_id]);
          if (!existing.rows.length) throw new HttpError(404, "Integração não encontrada.");
          let count = 0;
        for (const p of plants) {
          await client.query(
            `INSERT INTO monitor.plants
               (tenant_id, provider_account_id, provider_plant_id, name, kwp, kind, has_battery, city, lat, lng, timezone)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
             ON CONFLICT (provider_account_id, provider_plant_id) DO UPDATE SET
               name = EXCLUDED.name,
               kwp = COALESCE(EXCLUDED.kwp, monitor.plants.kwp),
               city = COALESCE(EXCLUDED.city, monitor.plants.city)`,
            [
              acc.tenant_id,
              acc.id,
              p.providerPlantId,
              p.name,
              p.kwp ?? null,
              p.kind ?? "on_grid",
              p.hasBattery ?? false,
              p.city ?? null,
              p.lat ?? null,
              p.lng ?? null,
              p.timezone ?? "America/Sao_Paulo",
            ]
          );
          count += 1;
        }

        await client.query(
          `INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, http_status, message)
           VALUES ($1, 'sync-plants', true, 200, $2)`,
          [acc.id, `Synced ${count} plants`]
        );
          return count;
        });

        sendJson(res, 200, { ok: true, syncedCount: upserted }, origin);
        return;
      }

      // GET /api/health-summary (staff)
      if (method === "GET" && url.pathname === "/api/health-summary") {
        const data = await withUserRls(auth.userId, async (client) => {
          const [offlinePlants, erroredAccounts, regionalAlerts, lastCollection] =
            await Promise.all([
              client.query(
                `SELECT p.id, p.name, p.city, lr.ts AS last_ts
                 FROM monitor.plants p
                 LEFT JOIN LATERAL (
                   SELECT ts FROM monitor.readings WHERE plant_id = p.id ORDER BY ts DESC LIMIT 1
                 ) lr ON true
                 WHERE p.active = true AND (lr.ts IS NULL OR lr.ts < now() - interval '30 minutes')
                 ORDER BY lr.ts ASC NULLS FIRST`
              ),
              client.query(
                `SELECT id, provider, label, status, last_ok_at, last_error
                 FROM monitor.provider_accounts
                 WHERE status <> 'ok'`
              ),
              client.query(
                `SELECT id, severity, status, opened_at, data
                 FROM monitor.alerts
                 WHERE type = 'regional_outage' AND status <> 'resolvido'
                 ORDER BY opened_at DESC`
              ),
              client.query(
                `SELECT max(ts) AS last_ok_at FROM monitor.integration_logs WHERE endpoint = 'collect' AND ok = true`
              ),
            ]);
          return {
            offlinePlants: offlinePlants.rows,
            erroredAccounts: erroredAccounts.rows,
            regionalAlerts: regionalAlerts.rows,
            lastCollectionAt: lastCollection.rows[0]?.last_ok_at ?? null,
          };
        });
        const providerHealth = await pool.query(
          `WITH authorized_accounts AS (
             SELECT a.id, a.provider, a.status
             FROM monitor.provider_accounts a
             WHERE EXISTS (SELECT 1 FROM monitor.members m
               WHERE m.tenant_id=a.tenant_id AND m.user_id=$1 AND m.role IN ('admin','tecnico'))
           ), latest AS (
             SELECT a.provider, p.id AS plant_id, lr.ts,
                    lr.raw->>'_ew_timestamp_source' AS time_source
             FROM authorized_accounts a
             JOIN monitor.plants p ON p.provider_account_id=a.id AND p.active
             LEFT JOIN LATERAL (
               SELECT ts, raw FROM monitor.readings WHERE plant_id=p.id ORDER BY ts DESC LIMIT 1
             ) lr ON true
           ), coverage AS (
             SELECT provider, count(*)::int AS active_plants,
                    count(*) FILTER(WHERE ts>=now()-interval '10 minutes' AND ts<=now()+interval '5 minutes' AND time_source='measurement')::int AS recent_measured,
                    count(*) FILTER(WHERE ts>=now()-interval '10 minutes' AND ts<=now()+interval '5 minutes' AND time_source='received')::int AS recent_received,
                    count(*) FILTER(WHERE ts>=now()-interval '10 minutes' AND ts<=now()+interval '5 minutes' AND COALESCE(time_source,'unknown') NOT IN ('measurement','received'))::int AS recent_unknown,
                    count(*) FILTER(WHERE ts IS NULL)::int AS missing,
                    count(*) FILTER(WHERE ts IS NOT NULL AND (ts<now()-interval '10 minutes' OR ts>now()+interval '5 minutes'))::int AS stale
             FROM latest GROUP BY provider
           ), attempts AS (
             SELECT a.provider, max(x.ts) AS last_attempt_at, max(y.ts) AS last_success_at,
                    count(*) FILTER(WHERE a.status<>'ok')::int AS accounts_with_errors
             FROM authorized_accounts a
             LEFT JOIN LATERAL (SELECT ts FROM monitor.integration_logs WHERE provider_account_id=a.id AND endpoint IN ('collect','collect-start') ORDER BY ts DESC LIMIT 1) x ON true
             LEFT JOIN LATERAL (SELECT ts FROM monitor.integration_logs WHERE provider_account_id=a.id AND endpoint='collect' AND ok ORDER BY ts DESC LIMIT 1) y ON true
             GROUP BY a.provider
           )
           SELECT attempts.*, COALESCE(c.active_plants,0) AS active_plants,
                  COALESCE(c.recent_measured,0) AS recent_measured, COALESCE(c.recent_received,0) AS recent_received,
                  COALESCE(c.recent_unknown,0) AS recent_unknown, COALESCE(c.missing,0) AS missing, COALESCE(c.stale,0) AS stale
           FROM attempts LEFT JOIN coverage c USING(provider) ORDER BY attempts.provider`,
          [auth.userId]
        );
        sendJson(res, 200, { ...data, providerHealth: providerHealth.rows }, origin);
        return;
      }

      // PUT /api/devices/:deviceId/mppt-config — mark MPPT/string inputs connected or disconnected (staff)
      const mpptCfgMatch =
        /^\/api\/devices\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/mppt-config$/i.exec(url.pathname);
      if (method === "PUT" && mpptCfgMatch) {
        const deviceId = mpptCfgMatch[1];
        const body = await readJsonBody(req);
        const mpptIndex = body.mpptIndex;
        const connected = parseBoolean(body.connected, "connected");
        const label = body.label === null || body.label === undefined ? null : boundedText(body.label, "label", 120, true);

        if (typeof mpptIndex !== "number" || !Number.isInteger(mpptIndex) || mpptIndex < 1 || mpptIndex > 64) {
          sendJson(
            res,
            400,
            { error: "mpptIndex deve ser um inteiro entre 1 e 64." },
            origin
          );
          return;
        }

        const resolvedAlerts = await withUserRls(auth.userId, async (client) => {
          await client.query(
            `INSERT INTO monitor.device_mppt_config (device_id, mppt_index, connected, label, updated_at)
             VALUES ($1, $2, $3, $4, now())
             ON CONFLICT (device_id, mppt_index) DO UPDATE SET
               connected = EXCLUDED.connected,
               label = COALESCE(EXCLUDED.label, monitor.device_mppt_config.label),
               updated_at = now()`,
            [deviceId, mpptIndex, connected, label]
          );

          // If marked disconnected, immediately resolve any open string alert for this (deviceId, mpptIndex)
          if (!connected) {
            const resAlert = await client.query<{ id: string }>(
              `UPDATE monitor.alerts
               SET status = 'resolvido', resolved_at = now()
               WHERE status <> 'resolvido'
                 AND type IN ('string_loss', 'string_deviation')
                 AND data->>'deviceId' = $1
                 AND (data->>'mpptIndex')::int = $2
               RETURNING id`,
              [deviceId, mpptIndex]
            );
            return resAlert.rows.length;
          }
          return 0;
        });

        sendJson(
          res,
          200,
          { ok: true, deviceId, mpptIndex, connected, resolvedAlerts },
          origin
        );
        return;
      }

      // GET / PUT /api/alert-params (persisted per tenant).
      if (method === "GET" && url.pathname === "/api/alert-params") {
        const tenantId = await tenantScope(pool, auth.userId, url.searchParams.get("tenantId"), ["admin", "tecnico"]);
        const params = await withUserRls(auth.userId, async (client) => {
          const r = await client.query<{ params: PartialAlertRuleParams }>(
            "SELECT params FROM monitor.tenant_alert_params WHERE tenant_id = $1", [tenantId]
          );
          return mergeAlertParams(r.rows[0]?.params);
        });
        sendJson(res, 200, { params }, origin);
        return;
      }

      if (method === "PUT" && url.pathname === "/api/alert-params") {
        const body = await readJsonBody(req);
        const tenantId = parseUuid(body.tenantId, "tenantId");
        const incoming = parseAlertParams(body.params);
        const merged = mergeAlertParams(incoming);
        if (merged.stringDiagnostics.warningDeviationPct > merged.stringDiagnostics.criticalDeviationPct) {
          throw new HttpError(400, "Desvio crítico não pode ser inferior ao de aviso.");
        }
        if (!(await requireTenantAdmin(auth.userId, tenantId))) throw new HttpError(403, "Sem autorização para esta empresa.");
        await withUserRls(auth.userId, async (client) => {
          await client.query(
            `INSERT INTO monitor.tenant_alert_params (tenant_id, params, updated_at)
             VALUES ($1, $2, now())
             ON CONFLICT (tenant_id) DO UPDATE SET
               params = EXCLUDED.params,
               updated_at = now()`,
            [tenantId, JSON.stringify(merged)]
          );
        });
        sendJson(res, 200, { ok: true, params: merged }, origin);
        return;
      }

      // Tenant-wide generation/notification mode: administration only. Local UI mute is separate.
      if (url.pathname === "/api/alert-mode" && (method === "GET" || method === "PUT")) {
        const body = method === "PUT" ? await readJsonBody(req) : null;
        const tenantId = await tenantScope(pool, auth.userId, body ? body.tenantId : url.searchParams.get("tenantId"), ["admin"]);
        const flags = body ? parseAlertMode(body) : null;
        const mode = await ownerTransaction(pool, async client => {
          await assertTenantAdmin(client, auth.userId, tenantId);
          const result = await client.query<{ generation_enabled: boolean; notifications_enabled: boolean; supported: boolean }>(
            `SELECT COALESCE((to_jsonb(t)->>'alert_generation_enabled')::boolean, true) AS generation_enabled,
                    COALESCE((to_jsonb(t)->>'alert_notifications_enabled')::boolean, true) AS notifications_enabled,
                    (to_jsonb(t) ? 'alert_generation_enabled') AND (to_jsonb(t) ? 'alert_notifications_enabled') AS supported
               FROM monitor.tenants t WHERE id = $1 FOR UPDATE`, [tenantId]);
          const current = result.rows[0];
          if (!current || !current.supported) {
            throw new HttpError(409, "Atualização do banco necessária para o modo de alertas.");
          }
          if (flags) {
            if (flags.generationEnabled !== current.generation_enabled || flags.notificationsEnabled !== current.notifications_enabled) {
              await client.query(
                "UPDATE monitor.tenants SET alert_generation_enabled = $2, alert_notifications_enabled = $3 WHERE id = $1",
                [tenantId, flags.generationEnabled, flags.notificationsEnabled]);
              await client.query(
                `INSERT INTO monitor.alert_mode_audit (tenant_id, actor_user_id, previous_generation_enabled, previous_notifications_enabled, generation_enabled, notifications_enabled)
                 VALUES ($1,$2,$3,$4,$5,$6)`,
                [tenantId, auth.userId, current.generation_enabled, current.notifications_enabled, flags.generationEnabled, flags.notificationsEnabled]);
            }
            return flags;
          }
          return { generationEnabled: current.generation_enabled, notificationsEnabled: current.notifications_enabled };
        });
        sendJson(res, 200, { tenantId, ...mode }, origin);
        return;
      }

      // PATCH /api/customers/:userId — edit customer profile, system config & linked plants (admin only)
      const custMatch = /^\/api\/customers\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
        url.pathname
      );
      if (method === "PATCH" && custMatch) {
        const targetUserId = parseUuid(custMatch[1], "customerId");
        const body = await readJsonBody(req);
        const tenantId = parseUuid(body.tenantId, "tenantId");
        const name = body.name === undefined ? null : boundedText(body.name, "Nome", 120);
        const email = body.email === undefined ? null : parseEmail(body.email);
        const phoneProvided = body.phone !== undefined;
        const phone = body.phone == null ? null : boundedText(body.phone, "Telefone", 64, true) || null;
        const tariffProvided = body.tariffBrl !== undefined;
        const tariffBrl = parseTariff(body.tariffBrl);
        const notesProvided = body.notes !== undefined;
        const notes = body.notes == null ? null : boundedText(body.notes, "Observações", 4000, true) || null;
        const plantIds = body.plantIds === undefined ? null : parseUuidList(body.plantIds, "plantIds");
        const plantConfig = parsePlantConfig(body.plantConfig);
        await ownerTransaction(pool, async client => {
          // Validate every resource before performing any privileged write.
          await assertTenantAdmin(client, auth.userId, tenantId);
          await assertTenantCustomer(client, tenantId, targetUserId);
          if (plantIds) await assertTenantPlants(client, tenantId, plantIds);

          if (name !== null || email !== null) {
            const user = (await client.query<{ name: string | null; email: string }>(
              'SELECT name, email FROM neon_auth."user" WHERE id = $1 FOR UPDATE',
              [targetUserId])).rows[0];
            if (!user) throw new HttpError(404, "Cliente não encontrado.");
            const nameChanged = name !== null && name !== user.name;
            const emailChanged = email !== null && email !== user.email;
            if (nameChanged || emailChanged) {
              // Auth profile is global. A tenant cannot alter a shared user's identity.
              const other = await client.query(
                "SELECT 1 FROM monitor.members WHERE user_id = $1 AND tenant_id <> $2 LIMIT 1",
                [targetUserId, tenantId]);
              if (other.rows.length) throw new HttpError(409, "A identidade deste cliente é compartilhada com outra empresa. Solicite a atualização pelo próprio usuário.");
              await client.query(
                `UPDATE neon_auth."user"
                 SET email = COALESCE($2::text, email), name = COALESCE($3::text, name),
                     "emailVerified" = CASE WHEN $2::text IS NOT NULL AND email <> $2 THEN false ELSE "emailVerified" END,
                     "updatedAt" = now()
                 WHERE id = $1`,
                [targetUserId, email, name]
              );
            }
          }
          if (phoneProvided || tariffProvided || notesProvided) {
            await client.query(
              `UPDATE monitor.members SET
                  phone = CASE WHEN $3::boolean THEN $4::text ELSE phone END,
                  tariff_brl = CASE WHEN $5::boolean THEN $6::numeric ELSE tariff_brl END,
                  notes = CASE WHEN $7::boolean THEN $8::text ELSE notes END
               WHERE tenant_id = $1 AND user_id = $2 AND role = 'cliente'`,
              [tenantId, targetUserId, phoneProvided, phone, tariffProvided, tariffBrl, notesProvided, notes]
            );
          }

          let targetPlantIds = plantIds;
          if (plantIds !== null) {
            await client.query(
              `DELETE FROM monitor.plant_customers pc USING monitor.plants p
               WHERE pc.plant_id = p.id AND p.tenant_id = $1 AND pc.user_id = $2`,
              [tenantId, targetUserId]
            );
            if (plantIds.length) await client.query(
              `INSERT INTO monitor.plant_customers (plant_id, user_id)
               SELECT id, $2 FROM monitor.plants WHERE tenant_id = $1 AND id = ANY($3::uuid[])
               ON CONFLICT DO NOTHING`, [tenantId, targetUserId, plantIds]);
          } else if (plantConfig) {
            const linked = await client.query<{ plant_id: string }>(
              `SELECT pc.plant_id FROM monitor.plant_customers pc JOIN monitor.plants p ON p.id = pc.plant_id
               WHERE p.tenant_id = $1 AND pc.user_id = $2`, [tenantId, targetUserId]);
            targetPlantIds = linked.rows.map(r => r.plant_id);
          }
          if (targetPlantIds && plantConfig) {
            await assertTenantPlants(client, tenantId, targetPlantIds);
            await applyPlantConfigForCustomer(client, tenantId, targetPlantIds, plantConfig);
          }
        });
        sendJson(res, 200, { ok: true }, origin);
        return;
      }

      // DELETE /api/customers/:userId — atomically remove only this tenant's customer links & membership
      if (method === "DELETE" && custMatch) {
        const targetUserId = parseUuid(custMatch[1], "customerId");
        const body = await readJsonBody(req);
        const tenantId = parseUuid(url.searchParams.get("tenantId") ?? body.tenantId, "tenantId");
        await ownerTransaction(pool, async client => {
          await assertTenantAdmin(client, auth.userId, tenantId);
          await assertTenantCustomer(client, tenantId, targetUserId);
          await client.query(
            `DELETE FROM monitor.plant_customers pc USING monitor.plants p
             WHERE pc.plant_id = p.id AND p.tenant_id = $1 AND pc.user_id = $2`, [tenantId, targetUserId]);
          await client.query("DELETE FROM monitor.members WHERE tenant_id = $1 AND user_id = $2 AND role = 'cliente'",
            [tenantId, targetUserId]);
        });
        sendJson(res, 200, { ok: true }, origin);
        return;
      }

      // GET /api/integrations/logs (admin only via RLS)
      if (method === "GET" && url.pathname === "/api/integrations/logs") {
        const logs = await withUserRls(auth.userId, async (client) => {
          const r = await client.query(
            `SELECT l.id, l.ts, l.endpoint, l.ok, l.http_status, l.message,
                    pa.label AS account_label, pa.provider
             FROM monitor.integration_logs l
             JOIN monitor.provider_accounts pa ON pa.id = l.provider_account_id
             ORDER BY l.ts DESC
             LIMIT 40`
          );
          return r.rows;
        });
        sendJson(res, 200, { logs }, origin);
        return;
      }

      // GET /api/collector-status (authenticated) — latest collection timestamps & per-account status
      if (method === "GET" && url.pathname === "/api/collector-status") {
        const [accountsRes, recentRunsRes, lastOkRes] = await Promise.all([
          withUserRls(auth.userId, async (client) => {
            const r = await client.query<{
              id: string;
              provider: string;
              label: string;
              status: string;
              last_ok_at: string | null;
              last_error: string | null;
            }>(
              `SELECT id, provider, label, status, last_ok_at, last_error
               FROM monitor.provider_accounts
               ORDER BY label ASC`
            );
            return r.rows;
          }),
          withUserRls(auth.userId, async (client) => {
            const r = await client.query<{
              id: string;
              ts: string;
              ok: boolean;
              http_status: number | null;
              message: string | null;
              provider: string;
              account_label: string;
            }>(
              `SELECT l.id, l.ts, l.ok, l.http_status, l.message,
                      pa.provider, pa.label AS account_label
               FROM monitor.integration_logs l
               JOIN monitor.provider_accounts pa ON pa.id = l.provider_account_id
               WHERE l.endpoint = 'collect'
               ORDER BY l.ts DESC
               LIMIT 10`
            );
            return r.rows;
          }),
          withUserRls(auth.userId, async (client) => {
            const r = await client.query<{ last_collect_at: string | null }>(
              `SELECT max(l.ts) AS last_collect_at
               FROM monitor.integration_logs l
               WHERE l.endpoint = 'collect' AND l.ok = true`
            );
            return r.rows[0]?.last_collect_at ?? null;
          }),
        ]);

        const staleMinutes = lastOkRes
          ? Math.max(
              0,
              Math.round((Date.now() - new Date(lastOkRes).getTime()) / 60_000)
            )
          : null;

        sendJson(
          res,
          200,
          {
            lastCollectAt: lastOkRes,
            staleMinutes,
            accounts: accountsRes,
            recentRuns: recentRunsRes,
          },
          origin
        );
        return;
      }

      // POST /api/collect-now (staff only, scoped to an authorized tenant).
      if (method === "POST" && url.pathname === "/api/collect-now") {
        const body = await readJsonBody(req);
        const tenantId = await tenantScope(pool, auth.userId, body.tenantId, ["admin", "tecnico"]);
        // Default respects provider cooldown; legacy explicit force is accepted only for admins.
        const force = body.force === undefined ? false : parseBoolean(body.force, "force");
        if (force && !(await requireTenantAdmin(auth.userId, tenantId))) {
          throw new HttpError(403, "Somente administradores podem solicitar coleta forçada.");
        }
        const scopedOptions = { db: pool, force, tenantId };
        const summary = await runCollectorWithLock(scopedOptions);
        // Avoid returning raw provider errors and internal account IDs from a staff-triggered run.
        sendJson(res, summary.accountsFailed > 0 ? 503 : 200, {
          durationMs: summary.durationMs, accountsProcessed: summary.accountsProcessed,
          accountsSkippedByCadence: summary.accountsSkippedByCadence, accountsFailed: summary.accountsFailed,
          readingsUpserted: summary.readingsUpserted, inverterReadingsUpserted: summary.inverterReadingsUpserted,
          dailyUpserted: summary.dailyUpserted, alertsOpened: summary.alertsOpened, alertsResolved: summary.alertsResolved,
          skippedBecauseRunning: summary.skippedBecauseRunning,
          ...(summary.accountsFailed > 0 ? { error: "Coleta parcialmente indisponível. Confira o estado das integrações." } : {}),
          errors: summary.errors.map(() => ({ message: "Falha de comunicação. Confira o estado da integração." })),
        }, origin);
        return;
      }

      // POST /api/customers — preflight all tenant resources before remote identity creation
      if (method === "POST" && url.pathname === "/api/customers") {
        const body = await readJsonBody(req);
        const tenantId = parseUuid(body.tenantId, "tenantId");
        const name = boundedText(body.name, "Nome", 120);
        const custEmail = parseEmail(body.email);
        const custPassword = parsePassword(body.password);
        const plantIds = body.plantIds === undefined ? [] : parseUuidList(body.plantIds, "plantIds");
        const plantConfig = parsePlantConfig(body.plantConfig);
        const phone = body.phone == null ? null : boundedText(body.phone, "Telefone", 64, true) || null;
        const tariffBrl = parseTariff(body.tariffBrl);
        const notes = body.notes == null ? null : boundedText(body.notes, "Observações", 4000, true) || null;

        await ownerTransaction(pool, async client => {
          await assertTenantAdmin(client, auth.userId, tenantId);
          await assertTenantPlants(client, tenantId, plantIds);
          // Existing identities require their own verified enrollment, never implicit cross-tenant linking.
          const duplicate = await client.query('SELECT 1 FROM neon_auth."user" WHERE lower(email) = $1 LIMIT 1', [custEmail]);
          if (duplicate.rows.length) throw new HttpError(409, "Já existe uma conta com este e-mail.");
        });

        const signUpRes = await fetch(`${authBaseUrl}/sign-up/email`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: origin ?? process.env.APP_ORIGIN ?? "https://ewmonitor-nu.vercel.app" },
          body: JSON.stringify({ email: custEmail, password: custPassword, name }),
          signal: AbortSignal.timeout(15000),
        });
        const signUpJson = (await signUpRes.json().catch(() => ({}))) as {
          user?: { id: string; email: string };
        };
        if (!signUpRes.ok || !signUpJson.user?.id) {
          throw new HttpError(400, "Não foi possível criar a conta do cliente.");
        }
        const newUserId = parseUuid(signUpJson.user.id, "customerId");
        try {
          await ownerTransaction(pool, async client => {
            await assertTenantAdmin(client, auth.userId, tenantId);
            await assertTenantPlants(client, tenantId, plantIds);
            // The remote auth API must not have returned a pre-existing shared identity.
            const existing = await client.query("SELECT 1 FROM monitor.members WHERE user_id = $1 LIMIT 1", [newUserId]);
            if (existing.rows.length) throw new HttpError(409, "A conta retornada já está associada a uma empresa.");
            await client.query(
              `INSERT INTO monitor.members (tenant_id, user_id, role, phone, tariff_brl, notes)
               VALUES ($1, $2, 'cliente', $3, $4, $5)`, [tenantId, newUserId, phone, tariffBrl, notes]);
            if (plantIds.length) await client.query(
              `INSERT INTO monitor.plant_customers (plant_id, user_id)
               SELECT id, $2 FROM monitor.plants WHERE tenant_id = $1 AND id = ANY($3::uuid[])
               ON CONFLICT DO NOTHING`, [tenantId, newUserId, plantIds]);
            await applyPlantConfigForCustomer(client, tenantId, plantIds, plantConfig);
          });
        } catch {
          // Remote identity creation is outside our DB transaction. Never delete a potentially
          // existing identity during recovery, and never claim the enrollment succeeded.
          console.error("[customer enrollment incomplete]", requestId);
          throw new HttpError(409, "Cadastro não concluído: a identidade pode ter sido criada, mas nenhum vínculo foi confirmado. Contate o suporte antes de tentar novamente.");
        }
        sendJson(res, 201, { customer: { userId: newUserId, email: custEmail, name } }, origin);
        return;
      }

      // GET /api/customers & POST /api/customers/link (staff only; pool query reads neon_auth."user" scoped by staff tenants)
      if (method === "GET" && url.pathname === "/api/customers") {
        const staffRes = await pool.query<{ tenant_id: string }>(
          `SELECT tenant_id
           FROM monitor.members
           WHERE user_id = $1 AND role IN ('admin', 'tecnico')`,
          [auth.userId]
        );
        const requested = url.searchParams.get("tenantId");
        const filterTenant = requested === null ? null : parseUuid(requested, "tenantId");
        const tenantIds = staffRes.rows.map((r) => r.tenant_id).filter(id => filterTenant === null || id === filterTenant);
        if (tenantIds.length === 0) {
          sendJson(res, 403, { error: "Staff role required" }, origin);
          return;
        }

        const r = await pool.query(
          `SELECT m.user_id, m.tenant_id, u.name, u.email, m.role,
                  m.phone, m.tariff_brl, m.notes,
                  COALESCE(
                    json_agg(
                      json_build_object(
                        'plant_id', p.id,
                        'plant_name', p.name,
                        'city', p.city,
                        'kwp', p.kwp,
                        'kind', p.kind,
                        'has_battery', p.has_battery,
                        'property_type', p.property_type,
                        'system_type', p.system_type,
                        'has_meter', p.has_meter
                      )
                      ORDER BY p.name ASC
                    ) FILTER (WHERE p.id IS NOT NULL),
                    '[]'
                  ) AS plants
           FROM monitor.members m
           JOIN neon_auth."user" u ON u.id = m.user_id
           LEFT JOIN monitor.plant_customers pc ON pc.user_id = m.user_id
           LEFT JOIN monitor.plants p ON p.id = pc.plant_id AND p.tenant_id = m.tenant_id
           WHERE m.tenant_id = ANY($1::uuid[]) AND m.role = 'cliente'
           GROUP BY m.user_id, m.tenant_id, u.name, u.email, m.role, m.phone, m.tariff_brl, m.notes
           ORDER BY COALESCE(NULLIF(trim(u.name), ''), u.email) ASC`,
          [tenantIds]
        );
        sendJson(res, 200, { customers: r.rows }, origin);
        return;
      }

      if (method === "POST" && url.pathname === "/api/customers/link") {
        const body = await readJsonBody(req);
        const plantId = parseUuid(body.plantId, "plantId");
        const customerUserId = parseUuid(body.userId, "userId");
        await ownerTransaction(pool, async client => {
          const plant = (await client.query<{ tenant_id: string }>(
            `SELECT p.tenant_id FROM monitor.plants p JOIN monitor.members m
             ON m.tenant_id = p.tenant_id AND m.user_id = $2 AND m.role = 'admin'
             WHERE p.id = $1 FOR SHARE OF p, m`, [plantId, auth.userId])).rows[0];
          if (!plant) throw new HttpError(404, "Usina não encontrada nesta empresa.");
          await assertTenantCustomer(client, plant.tenant_id, customerUserId);
          await client.query("INSERT INTO monitor.plant_customers (plant_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
            [plantId, customerUserId]);
        });
        sendJson(res, 200, { ok: true }, origin);
        return;
      }

      sendJson(res, 404, { error: "Not found" }, origin);
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message, requestId }, origin);
        return;
      }
      // Internal details (SQL, providers, secrets, account IDs) must not be returned.
      const code = typeof err === "object" && err !== null && "code" in err
        ? String((err as { code?: unknown }).code ?? "") : "";
      if (code === "23505") {
        sendJson(res, 409, { error: "Já existe um registro com estes dados.", requestId }, origin);
      } else if (code === "23503" || code === "23514" || code === "22P02") {
        sendJson(res, 400, { error: "Dados inválidos ou vínculo inexistente.", requestId }, origin);
      } else if (code === "42501") {
        sendJson(res, 403, { error: "Permissão insuficiente.", requestId }, origin);
      } else {
        console.error("[http]", requestId, err instanceof Error ? err.name : "unknown", code);
        sendJson(res, 500, { error: "Erro interno. Tente novamente.", requestId }, origin);
      }
    }
}

export function createServer(): http.Server {
  return http.createServer((req, res) => {
    void handleRequest(req, res);
  });
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith("http-app.js") ||
    process.argv[1].endsWith("http-app.ts"));

if (isMain) {
  const server = createServer();
  server.listen(PORT, () => {
    console.log(`ewmonitor server listening on http://127.0.0.1:${PORT}`);
  });

  const shutdown = async () => {
    server.close();
    await pool.end();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
