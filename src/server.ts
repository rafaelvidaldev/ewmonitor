import http from "node:http";
import { PORT } from "./env.js";
import { checkDbHealth, getAuthUserById, pool } from "./db.js";
import { authBaseUrl, authClient, authJwksUrl, verifyBearerToken } from "./auth.js";

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  body: unknown
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

export function createServer(): http.Server {
  return http.createServer(async (req, res) => {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

    try {
      if (method === "GET" && url.pathname === "/health") {
        const db = await checkDbHealth();
        sendJson(res, 200, {
          status: "ok",
          services: {
            postgres: db,
            auth: {
              baseUrl: authBaseUrl,
              jwksUrl: authJwksUrl,
            },
          },
        });
        return;
      }

      if (method === "POST" && url.pathname === "/auth/sign-up") {
        const body = await readJsonBody(req);
        const email = String(body.email ?? "");
        const password = String(body.password ?? "");
        const name = String(body.name ?? "");
        const result = await authClient.signUp.email({ email, password, name });
        if (result.error) {
          sendJson(res, 400, { error: result.error });
          return;
        }
        sendJson(res, 201, { data: result.data });
        return;
      }

      if (method === "POST" && url.pathname === "/auth/sign-in") {
        const body = await readJsonBody(req);
        const email = String(body.email ?? "");
        const password = String(body.password ?? "");
        const result = await authClient.signIn.email({ email, password });
        if (result.error) {
          sendJson(res, 401, { error: result.error });
          return;
        }
        sendJson(res, 200, { data: result.data });
        return;
      }

      if (method === "GET" && url.pathname === "/me") {
        const header = req.headers.authorization ?? "";
        const match = /^Bearer\s+(.+)$/i.exec(header);
        if (!match) {
          sendJson(res, 401, { error: "Unauthorized: missing Bearer token" });
          return;
        }

        let payload;
        try {
          payload = await verifyBearerToken(match[1]);
        } catch (err) {
          sendJson(res, 401, {
            error: "Unauthorized: invalid token",
            detail: err instanceof Error ? err.message : String(err),
          });
          return;
        }

        const userId = typeof payload.sub === "string" ? payload.sub : "";
        const dbUser = userId ? await getAuthUserById(userId) : null;

        sendJson(res, 200, {
          authenticated: true,
          sub: payload.sub,
          email: payload.email ?? dbUser?.email ?? null,
          user: dbUser,
        });
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, 500, {
        error: "Internal server error",
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith("server.js") || process.argv[1].endsWith("server.ts"));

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
