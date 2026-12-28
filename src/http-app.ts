import { resolvePlantCapabilities } from "./domain/plant-capabilities.js";
import http from "node:http";
import { PORT } from "./env.js";
import { checkDbHealth, getAuthUserById, pool, withUserRls } from "./db.js";
import {
  authBaseUrl,
  authClient,
  authJwksUrl,
  verifyBearerToken,
} from "./auth.js";
import {
  DEFAULT_ALERT_PARAMS,
  mergeAlertParams,
  type PartialAlertRuleParams,
} from "./domain/alerts/params.js";
import type { ProviderKind } from "./domain/types.js";
import { runCollectorWithLock } from "./services/collect-lock.js";
import { createProviderAdapter } from "./services/provider-factory.js";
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
  return [...DEFAULT_ALLOWED_ORIGINS, ...extra].includes(origin);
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

async function readJsonBody(
  req: http.IncomingMessage
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

async function authenticateRequest(
  req: http.IncomingMessage
): Promise<{ userId: string; email: string | null } | null> {
  const header = req.headers.authorization ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return null;

  try {
    const payload = await verifyBearerToken(match[1]);
    if (typeof payload.sub !== "string" || !payload.sub) return null;
    return {
      userId: payload.sub,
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

  await pool.query(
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

export async function handleRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<void> {
  const method = req.method ?? "GET";
  const origin = req.headers.origin;
  const proto = String(req.headers["x-forwarded-proto"] ?? "http");
  const isHttps = proto === "https";
  const url = new URL(
    req.url ?? "/",
    `${proto}://${req.headers.host ?? "localhost"}`
  );

  if (method === "OPTIONS") {
    setCorsHeaders(res, origin);
    res.writeHead(204);
    res.end();
    return;
  }

  try {
      // ------------------------------------------------------------------
      // Public health & auth proxy routes
      // ------------------------------------------------------------------
      if (method === "GET" && url.pathname === "/health") {
        const db = await checkDbHealth();
        sendJson(
          res,
          200,
          {
            status: "ok",
            services: {
              postgres: db,
              auth: { baseUrl: authBaseUrl, jwksUrl: authJwksUrl },
            },
          },
          origin
        );
        return;
      }

      if (method === "POST" && url.pathname === "/auth/sign-up") {
        const body = await readJsonBody(req);
        const result = await authClient.signUp.email({
          email: String(body.email ?? ""),
          password: String(body.password ?? ""),
          name: String(body.name ?? ""),
        });
        if (result.error) {
          sendJson(res, 400, { error: result.error }, origin);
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
          body: JSON.stringify({
            email: String(body.email ?? ""),
            password: String(body.password ?? ""),
          }),
        });
        const signInJson = (await signInRes.json().catch(() => ({}))) as Record<
          string,
          unknown
        >;
        if (!signInRes.ok) {
          sendJson(res, 401, { error: signInJson }, origin);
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

        sendJson(res, 200, { data: signInJson, token, sessionToken }, origin);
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
        if (!encoded) {
          sendJson(res, 401, { error: "Session expired" }, origin);
          return;
        }
        const authOrigin =
          origin ?? process.env.APP_ORIGIN ?? "https://ewmonitor-nu.vercel.app";
        const neonCookies = Buffer.from(encoded, "base64url").toString("utf8");
        const tokRes = await fetch(`${authBaseUrl}/token`, {
          method: "GET",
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
             JOIN monitor.tenants t ON t.id = m.tenant_id`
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
                    COALESCE(
                      CASE WHEN (lr.ts AT TIME ZONE p.timezone)::date = (now() AT TIME ZONE p.timezone)::date
                        THEN NULLIF(lr.raw->'station'->'dataItemMap'->>'day_power', '')::numeric END,
                      CASE WHEN (lr.ts AT TIME ZONE p.timezone)::date = (now() AT TIME ZONE p.timezone)::date
                        THEN NULLIF(lr.raw->'dataItemMap'->>'day_power', '')::numeric END,
                      ed.generated_kwh
                    ) AS today_kwh,
                    COALESCE(
                      NULLIF(lr.raw->'station'->'dataItemMap'->>'month_power', '')::numeric,
                      NULLIF(lr.raw->'dataItemMap'->>'month_power', '')::numeric
                    ) AS month_kwh,
                    COALESCE(
                      NULLIF(lr.raw->'station'->'dataItemMap'->>'total_power', '')::numeric,
                      NULLIF(lr.raw->'dataItemMap'->>'total_power', '')::numeric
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
          return r.rows.map((p) => {
            const capabilities = resolvePlantCapabilities(p);
            return { ...p, kind: capabilities.hasBattery ? "hybrid" : "on_grid", has_battery: capabilities.hasBattery, capabilities };
          });
        });
        sendJson(res, 200, { plants }, origin);
        return;
      }

      // Lightweight read-only polling for a single authorized plant. Never invokes manufacturer APIs.
      const liveMatch = /^\/api\/plants\/([0-9a-f-]{36})\/live$/i.exec(url.pathname);
      if (method === "GET" && liveMatch) {
        const live = await withUserRls(auth.userId, async (client) => {
          const result = await client.query(
            `SELECT p.id, lr.ts AS last_ts, lr.pv_w, lr.load_w, lr.grid_w, lr.battery_w,
                    lr.battery_soc, lr.grid_status, lr.work_mode
             FROM monitor.plants p
             LEFT JOIN LATERAL (
               SELECT ts, pv_w, load_w, grid_w, battery_w, battery_soc, grid_status, work_mode
               FROM monitor.readings WHERE plant_id = p.id ORDER BY ts DESC LIMIT 1
             ) lr ON true
             WHERE p.id = $1 AND p.active = true`, [liveMatch[1]]
          );
          return result.rows[0] ?? null;
        });
        sendJson(res, live ? 200 : 404, live ? { plant: live } : { error: "Usina não encontrada." }, origin);
        return;
      }

      // GET /api/plants/:id?range=day|week|month — plant detail + devices + MPPT configs + inverter readings + prev day + daily energy + alerts
      const plantDetailMatch = /^\/api\/plants\/([0-9a-f-]{36})$/i.exec(
        url.pathname
      );
      if (method === "GET" && plantDetailMatch) {
        const plantId = plantDetailMatch[1];
        const range = url.searchParams.get("range") ?? "day";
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
          };
        });

        if (!detail) {
          sendJson(res, 404, { error: "Plant not found" }, origin);
          return;
        }
        sendJson(res, 200, detail, origin);
        return;
      }

      // Record a technician-confirmed export configuration. Never sends a command to an inverter.
      const exportMatch = /^\/api\/plants\/([0-9a-f-]{36})\/export-mode$/i.exec(url.pathname);
      if (method === "PATCH" && exportMatch) {
        const body = await readJsonBody(req);
        const mode = body.exportMode;
        if (mode !== null && mode !== "zero_export" && mode !== "unrestricted" && mode !== "limited") {
          sendJson(res, 400, { error: "Informe um modo de exportação válido ou desconhecido (null)." }, origin);
          return;
        }
        const result = await pool.query<{ tenant_id: string; supported: boolean }>(
          `SELECT tenant_id, (to_jsonb(p) ? 'export_mode') AS supported FROM monitor.plants p WHERE id = $1`,
          [exportMatch[1]]
        );
        const plant = result.rows[0];
        if (!plant || !(await requireTenantAdmin(auth.userId, plant.tenant_id))) {
          sendJson(res, 403, { error: "Apenas o administrador da usina pode confirmar esta configuração." }, origin);
          return;
        }
        if (!plant.supported) {
          sendJson(res, 409, { error: "Atualização do banco de dados necessária para configurar o modo de exportação." }, origin);
          return;
        }
        await pool.query("UPDATE monitor.plants SET export_mode = $2 WHERE id = $1 AND tenant_id = $3",
          [exportMatch[1], mode, plant.tenant_id]);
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
      const alertPatchMatch = /^\/api\/alerts\/([0-9a-f-]{36})$/i.exec(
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
        const expoToken = String(body.expoToken ?? "").trim();
        const platform = String(body.platform ?? "unknown").trim();
        if (!expoToken) {
          sendJson(res, 400, { error: "expoToken is required" }, origin);
          return;
        }

        await withUserRls(auth.userId, async (client) => {
          await client.query(
            `INSERT INTO monitor.push_tokens (user_id, expo_token, platform, updated_at)
             VALUES ($1, $2, $3, now())
             ON CONFLICT (user_id, expo_token) DO UPDATE SET platform = EXCLUDED.platform, updated_at = now()`,
            [auth.userId, expoToken, platform]
          );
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
        const items = Array.isArray(body.settings) ? body.settings : [];
        await withUserRls(auth.userId, async (client) => {
          for (const item of items) {
            const rec = item as Record<string, unknown>;
            const type = String(rec.type ?? "");
            if (!type) continue;
            await client.query(
              `INSERT INTO monitor.alert_settings (user_id, type, enabled, quiet_start, quiet_end)
               VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (user_id, type) DO UPDATE SET
                 enabled = EXCLUDED.enabled,
                 quiet_start = EXCLUDED.quiet_start,
                 quiet_end = EXCLUDED.quiet_end`,
              [
                auth.userId,
                type,
                Boolean(rec.enabled ?? true),
                rec.quiet_start ? String(rec.quiet_start) : null,
                rec.quiet_end ? String(rec.quiet_end) : null,
              ]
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
        /^\/api\/integrations\/([0-9a-f-]{36})$/i.exec(url.pathname);
      if (method === "DELETE" && deleteAccMatch) {
        const accountId = deleteAccMatch[1];
        const accRes = await pool.query<{
          id: string;
          tenant_id: string;
          vault_secret_id: string | null;
          plant_count: number;
        }>(
          `SELECT pa.id, pa.tenant_id, pa.vault_secret_id,
                  (SELECT count(*)::int FROM monitor.plants p WHERE p.provider_account_id = pa.id) AS plant_count
           FROM monitor.provider_accounts pa
           WHERE pa.id = $1`,
          [accountId]
        );
        const acc = accRes.rows[0];
        if (!acc) {
          sendJson(res, 404, { error: "Integração não encontrada." }, origin);
          return;
        }
        if (!(await requireTenantAdmin(auth.userId, acc.tenant_id))) {
          sendJson(res, 403, { error: "Admin role required" }, origin);
          return;
        }
        if (acc.plant_count > 0) {
          sendJson(
            res,
            409,
            {
              error: `Esta integração possui ${acc.plant_count} usina(s) vinculada(s) e não pode ser removida.`,
            },
            origin
          );
          return;
        }

        await pool.query("DELETE FROM monitor.provider_accounts WHERE id = $1", [
          acc.id,
        ]);
        if (acc.vault_secret_id) {
          await pool.query(
            "DELETE FROM monitor.provider_secrets WHERE id = $1",
            [acc.vault_secret_id]
          );
        }
        sendJson(res, 200, { ok: true }, origin);
        return;
      }

      // save-credential (admin only -> stores AES-256-GCM ciphertext in monitor.provider_secrets)
      if (
        method === "POST" &&
        url.pathname === "/api/integrations/credentials"
      ) {
        const body = await readJsonBody(req);
        const tenantId = String(body.tenantId ?? "");
        const provider = String(body.provider ?? "") as ProviderKind;
        const label = String(body.label ?? "").trim();
        const baseUrl = body.baseUrl ? String(body.baseUrl).trim() : null;
        const credentials = (body.credentials ?? {}) as Record<string, unknown>;

        if (!tenantId || !provider || !label) {
          sendJson(
            res,
            400,
            { error: "tenantId, provider and label are required" },
            origin
          );
          return;
        }

        const isAdmin = await requireTenantAdmin(auth.userId, tenantId);
        if (!isAdmin) {
          sendJson(res, 403, { error: "Admin role required" }, origin);
          return;
        }

        const encrypted = encryptCredentialPayload(credentials);
        const secretRes = await pool.query<{ id: string }>(
          `INSERT INTO monitor.provider_secrets (encrypted_payload)
           VALUES ($1) RETURNING id`,
          [encrypted]
        );
        const secretId = secretRes.rows[0].id;

        const accRes = await pool.query(
          `INSERT INTO monitor.provider_accounts
             (tenant_id, provider, label, base_url, vault_secret_id, status)
           VALUES ($1, $2, $3, $4, $5, 'ok')
           RETURNING id, tenant_id, provider, label, base_url, status, created_at`,
          [tenantId, provider, label, baseUrl, secretId]
        );

        sendJson(res, 201, { account: accRes.rows[0] }, origin);
        return;
      }

      // test-connection (admin only)
      const testConnMatch =
        /^\/api\/integrations\/([0-9a-f-]{36})\/test$/i.exec(url.pathname);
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
           LEFT JOIN monitor.provider_secrets ps ON ps.id = pa.vault_secret_id
           WHERE pa.id = $1`,
          [accountId]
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

        try {
          const decrypted = decryptCredentialPayload(acc.encrypted_payload);
          const adapter = createProviderAdapter(acc, decrypted);
          await adapter.testConnection();

          await pool.query(
            `UPDATE monitor.provider_accounts SET status = 'ok', last_ok_at = now(), last_error = NULL WHERE id = $1`,
            [acc.id]
          );
          await pool.query(
            `INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, http_status, message)
             VALUES ($1, 'test-connection', true, 200, 'Connection OK')`,
            [acc.id]
          );
          sendJson(res, 200, { ok: true }, origin);
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Connection failed";
          await pool.query(
            `UPDATE monitor.provider_accounts SET status = 'erro', last_error = $2 WHERE id = $1`,
            [acc.id, msg.slice(0, 500)]
          );
          await pool.query(
            `INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, message)
             VALUES ($1, 'test-connection', false, $2)`,
            [acc.id, msg.slice(0, 500)]
          );
          sendJson(res, 200, { ok: false, error: msg }, origin);
        }
        return;
      }

      // sync-plants (admin only)
      const syncMatch =
        /^\/api\/integrations\/([0-9a-f-]{36})\/sync-plants$/i.exec(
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
           LEFT JOIN monitor.provider_secrets ps ON ps.id = pa.vault_secret_id
           WHERE pa.id = $1`,
          [accountId]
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

        let upserted = 0;
        for (const p of plants) {
          await pool.query(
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
          upserted += 1;
        }

        await pool.query(
          `INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, http_status, message)
           VALUES ($1, 'sync-plants', true, 200, $2)`,
          [acc.id, `Synced ${upserted} plants`]
        );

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
                `SELECT max(last_ok_at) AS last_ok_at FROM monitor.provider_accounts`
              ),
            ]);
          return {
            offlinePlants: offlinePlants.rows,
            erroredAccounts: erroredAccounts.rows,
            regionalAlerts: regionalAlerts.rows,
            lastCollectionAt: lastCollection.rows[0]?.last_ok_at ?? null,
          };
        });
        sendJson(res, 200, data, origin);
        return;
      }

      // PUT /api/devices/:deviceId/mppt-config — mark MPPT/string inputs connected or disconnected (staff)
      const mpptCfgMatch =
        /^\/api\/devices\/([0-9a-f-]{36})\/mppt-config$/i.exec(url.pathname);
      if (method === "PUT" && mpptCfgMatch) {
        const deviceId = mpptCfgMatch[1];
        const body = await readJsonBody(req);
        const mpptIndex = Number(body.mpptIndex);
        const connected = Boolean(body.connected);
        const label = body.label ? String(body.label).trim() : null;

        if (!Number.isInteger(mpptIndex) || mpptIndex < 1 || mpptIndex > 64) {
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

      // GET / PUT /api/alert-params (persisted per tenant in monitor.tenant_alert_params)
      if (method === "GET" && url.pathname === "/api/alert-params") {
        const params = await withUserRls(auth.userId, async (client) => {
          const r = await client.query<{ params: PartialAlertRuleParams }>(
            "SELECT params FROM monitor.tenant_alert_params LIMIT 1"
          );
          return mergeAlertParams(r.rows[0]?.params);
        });
        sendJson(res, 200, { params }, origin);
        return;
      }

      if (method === "PUT" && url.pathname === "/api/alert-params") {
        const body = await readJsonBody(req);
        const tenantId = String(body.tenantId ?? "");
        const incoming = (body.params ?? {}) as PartialAlertRuleParams;
        if (!tenantId) {
          sendJson(res, 400, { error: "tenantId é obrigatório." }, origin);
          return;
        }
        const merged = mergeAlertParams(incoming);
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

      // PATCH /api/customers/:userId — edit customer profile, system config & linked plants (admin only)
      const custMatch = /^\/api\/customers\/([0-9a-f-]{36})$/i.exec(
        url.pathname
      );
      if (method === "PATCH" && custMatch) {
        const targetUserId = custMatch[1];
        const body = await readJsonBody(req);
        const tenantId = String(body.tenantId ?? "");
        const name = body.name !== undefined ? String(body.name).trim() : null;
        const email =
          body.email !== undefined
            ? String(body.email).trim().toLowerCase()
            : null;
        const phoneProvided = body.phone !== undefined;
        const phone = phoneProvided
          ? String(body.phone ?? "").trim() || null
          : null;
        const tariffProvided = body.tariffBrl !== undefined;
        const rawTariff =
          tariffProvided && body.tariffBrl !== null && body.tariffBrl !== ""
            ? Number(String(body.tariffBrl).replace(",", "."))
            : null;
        const tariffBrl =
          rawTariff !== null && Number.isFinite(rawTariff) && rawTariff > 0
            ? rawTariff
            : null;
        const notesProvided = body.notes !== undefined;
        const notes = notesProvided
          ? String(body.notes ?? "").trim() || null
          : null;
        const plantIds = Array.isArray(body.plantIds)
          ? body.plantIds.map(String).filter(Boolean)
          : null;

        if (!tenantId || !(await requireTenantAdmin(auth.userId, tenantId))) {
          sendJson(res, 403, { error: "Admin role required" }, origin);
          return;
        }

        if (email !== null && email !== "") {
          try {
            await pool.query(
              'UPDATE neon_auth."user" SET email = $2, "updatedAt" = now() WHERE id = $1',
              [targetUserId, email]
            );
          } catch (emailErr) {
            const pgCode =
              typeof emailErr === "object" && emailErr !== null
                ? (emailErr as { code?: string }).code
                : undefined;
            if (pgCode === "23505") {
              sendJson(
                res,
                409,
                { error: "Já existe outro usuário cadastrado com esse e-mail." },
                origin
              );
              return;
            }
            throw emailErr;
          }
        }

        if (name) {
          await pool.query(
            'UPDATE neon_auth."user" SET name = $2, "updatedAt" = now() WHERE id = $1',
            [targetUserId, name]
          );
        }

        if (phoneProvided || tariffProvided || notesProvided) {
          await pool.query(
            `UPDATE monitor.members
             SET
               phone = CASE WHEN $3::boolean THEN $4::text ELSE phone END,
               tariff_brl = CASE WHEN $5::boolean THEN $6::numeric ELSE tariff_brl END,
               notes = CASE WHEN $7::boolean THEN $8::text ELSE notes END
             WHERE tenant_id = $1 AND user_id = $2`,
            [
              tenantId,
              targetUserId,
              phoneProvided,
              phone,
              tariffProvided,
              tariffBrl,
              notesProvided,
              notes,
            ]
          );
        }

        let targetPlantIds = plantIds;
        if (plantIds !== null) {
          await pool.query(
            `DELETE FROM monitor.plant_customers pc
             USING monitor.plants p
             WHERE pc.plant_id = p.id AND p.tenant_id = $1 AND pc.user_id = $2`,
            [tenantId, targetUserId]
          );
          for (const pid of plantIds) {
            await pool.query(
              `INSERT INTO monitor.plant_customers (plant_id, user_id)
               VALUES ($1, $2) ON CONFLICT DO NOTHING`,
              [pid, targetUserId]
            );
          }
        } else if (body.plantConfig) {
          const linkedRes = await pool.query<{ plant_id: string }>(
            `SELECT pc.plant_id
             FROM monitor.plant_customers pc
             JOIN monitor.plants p ON p.id = pc.plant_id
             WHERE p.tenant_id = $1 AND pc.user_id = $2`,
            [tenantId, targetUserId]
          );
          targetPlantIds = linkedRes.rows.map((r) => r.plant_id);
        }

        if (targetPlantIds && targetPlantIds.length > 0 && body.plantConfig) {
          await applyPlantConfigForCustomer(
            tenantId,
            targetPlantIds,
            body.plantConfig
          );
        }

        sendJson(res, 200, { ok: true }, origin);
        return;
      }

      // DELETE /api/customers/:userId — unlink all tenant plants & remove customer membership (admin only)
      if (method === "DELETE" && custMatch) {
        const targetUserId = custMatch[1];
        const body = await readJsonBody(req).catch(
          () => ({}) as Record<string, unknown>
        );
        const tenantId =
          url.searchParams.get("tenantId") ?? String(body.tenantId ?? "");

        if (!tenantId || !(await requireTenantAdmin(auth.userId, tenantId))) {
          sendJson(res, 403, { error: "Admin role required" }, origin);
          return;
        }

        await pool.query(
          `DELETE FROM monitor.plant_customers pc
           USING monitor.plants p
           WHERE pc.plant_id = p.id AND p.tenant_id = $1 AND pc.user_id = $2`,
          [tenantId, targetUserId]
        );
        await pool.query(
          `DELETE FROM monitor.members
           WHERE tenant_id = $1 AND user_id = $2 AND role = 'cliente'`,
          [tenantId, targetUserId]
        );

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

      // POST /api/collect-now (staff only)
      // Body: { force?: boolean } — manual click uses force=true; auto-poll uses force=false (respects cadence)
      if (method === "POST" && url.pathname === "/api/collect-now") {
        const staffCheck = await pool.query<{ ok: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM monitor.members
             WHERE user_id = $1 AND role IN ('admin', 'tecnico')
           ) AS ok`,
          [auth.userId]
        );
        if (!staffCheck.rows[0]?.ok) {
          sendJson(res, 403, { error: "Staff role required" }, origin);
          return;
        }
        const body = await readJsonBody(req).catch(
          () => ({}) as Record<string, unknown>
        );
        const force = body.force !== undefined ? Boolean(body.force) : true;
        const summary = await runCollectorWithLock({ db: pool, force });
        sendJson(res, 200, summary, origin);
        return;
      }

      // POST /api/customers — create customer access + optionally link plants (admin only)
      if (method === "POST" && url.pathname === "/api/customers") {
        const body = await readJsonBody(req);
        const tenantId = String(body.tenantId ?? "");
        const name = String(body.name ?? "").trim();
        const custEmail = String(body.email ?? "").trim().toLowerCase();
        const custPassword = String(body.password ?? "");
        const plantIds = Array.isArray(body.plantIds)
          ? body.plantIds.map(String).filter(Boolean)
          : [];

        if (!tenantId || !name || !custEmail || custPassword.length < 8) {
          sendJson(
            res,
            400,
            { error: "tenantId, name, email e senha (mínimo 8 caracteres) são obrigatórios." },
            origin
          );
          return;
        }

        if (!(await requireTenantAdmin(auth.userId, tenantId))) {
          sendJson(res, 403, { error: "Admin role required" }, origin);
          return;
        }

        const signUpRes = await fetch(`${authBaseUrl}/sign-up/email`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: origin ?? `http://127.0.0.1:${PORT}`,
          },
          body: JSON.stringify({
            email: custEmail,
            password: custPassword,
            name,
          }),
        });
        const signUpJson = (await signUpRes.json().catch(() => ({}))) as {
          user?: { id: string; email: string };
          message?: string;
        };

        if (!signUpRes.ok || !signUpJson.user?.id) {
          sendJson(
            res,
            400,
            { error: signUpJson.message ?? "Não foi possível criar o cliente no Neon Auth." },
            origin
          );
          return;
        }

        const newUserId = signUpJson.user.id;
        const phone =
          body.phone !== undefined
            ? String(body.phone ?? "").trim() || null
            : null;
        const rawTariff =
          body.tariffBrl !== undefined &&
          body.tariffBrl !== null &&
          body.tariffBrl !== ""
            ? Number(String(body.tariffBrl).replace(",", "."))
            : null;
        const tariffBrl =
          rawTariff !== null && Number.isFinite(rawTariff) && rawTariff > 0
            ? rawTariff
            : null;
        const notes =
          body.notes !== undefined
            ? String(body.notes ?? "").trim() || null
            : null;

        await pool.query(
          `INSERT INTO monitor.members (tenant_id, user_id, role, phone, tariff_brl, notes)
           VALUES ($1, $2, 'cliente', $3, $4, $5)
           ON CONFLICT (tenant_id, user_id) DO UPDATE SET
             phone = COALESCE(EXCLUDED.phone, monitor.members.phone),
             tariff_brl = COALESCE(EXCLUDED.tariff_brl, monitor.members.tariff_brl),
             notes = COALESCE(EXCLUDED.notes, monitor.members.notes)`,
          [tenantId, newUserId, phone, tariffBrl, notes]
        );

        for (const pid of plantIds) {
          await pool.query(
            `INSERT INTO monitor.plant_customers (plant_id, user_id)
             VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [pid, newUserId]
          );
        }

        if (plantIds.length > 0 && body.plantConfig) {
          await applyPlantConfigForCustomer(
            tenantId,
            plantIds,
            body.plantConfig
          );
        }

        sendJson(
          res,
          201,
          { customer: { userId: newUserId, email: custEmail, name } },
          origin
        );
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
        const tenantIds = staffRes.rows.map((r) => r.tenant_id);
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
                        'plant_id', pc.plant_id,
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
                    ) FILTER (WHERE pc.plant_id IS NOT NULL),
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
        const plantId = String(body.plantId ?? "");
        const customerUserId = String(body.userId ?? "");
        if (!plantId || !customerUserId) {
          sendJson(
            res,
            400,
            { error: "plantId and userId are required" },
            origin
          );
          return;
        }

        await withUserRls(auth.userId, async (client) => {
          await client.query(
            `INSERT INTO monitor.plant_customers (plant_id, user_id)
             VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [plantId, customerUserId]
          );
        });
        sendJson(res, 200, { ok: true }, origin);
        return;
      }

      sendJson(res, 404, { error: "Not found" }, origin);
    } catch (err) {
      sendJson(
        res,
        500,
        {
          error: "Internal server error",
          detail: err instanceof Error ? err.message : String(err),
        },
        origin
      );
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
