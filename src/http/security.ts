import type { IncomingMessage } from "node:http";
import type { Pool, PoolClient } from "pg";

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "HttpError";
  }
}

export const MAX_JSON_BODY_BYTES = 128 * 1024;
export const UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID_RE = new RegExp(`^${UUID_PATTERN}$`, "i");

export function parseUuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw new HttpError(400, `${field} deve ser um UUID válido.`);
  }
  return value.toLowerCase();
}

export function parseUuidList(value: unknown, field: string, max = 500): string[] {
  if (!Array.isArray(value) || value.length > max) {
    throw new HttpError(400, `${field} deve ser uma lista com até ${max} itens.`);
  }
  return [...new Set(value.map((item) => parseUuid(item, field)))];
}

export function parseRecord(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, `${field} deve ser um objeto JSON.`);
  }
  return value as Record<string, unknown>;
}

export function parseBoolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") throw new HttpError(400, `${field} deve ser booleano.`);
  return value;
}

export function boundedText(value: unknown, field: string, max: number, allowEmpty = false): string {
  if (typeof value !== "string" || value.length > max || (!allowEmpty && !value.trim())) {
    throw new HttpError(400, `${field} inválido (máximo de ${max} caracteres).`);
  }
  return value.trim();
}

export function parseEmail(value: unknown): string {
  const email = boundedText(value, "e-mail", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "E-mail inválido.");
  return email;
}

export function parsePassword(value: unknown): string {
  // Preserve exact whitespace: passwords must never be trimmed.
  if (typeof value !== "string" || value.length < 8 || value.length > 256) {
    throw new HttpError(400, "A senha deve ter entre 8 e 256 caracteres.");
  }
  return value;
}

export async function readJsonBody(
  req: IncomingMessage,
  maxBytes = MAX_JSON_BODY_BYTES,
): Promise<Record<string, unknown>> {
  const rawLength = req.headers["content-length"];
  if (typeof rawLength === "string" && Number(rawLength) > maxBytes) {
    req.resume();
    throw new HttpError(413, "Corpo da requisição muito grande.");
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > maxBytes) {
      req.resume();
      throw new HttpError(413, "Corpo da requisição muito grande.");
    }
    chunks.push(buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    return parseRecord(JSON.parse(raw), "Corpo");
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, "Corpo JSON inválido.");
  }
}

/** For owner-only operations that cannot use the application RLS role, execute all
 * authorization checks and writes on one transaction. Never hold over network I/O. */
export async function ownerTransaction<T>(db: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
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

export type TenantRole = "admin" | "tecnico" | "cliente";
type Queryer = Pick<Pool | PoolClient, "query">;

export async function tenantScope(
  db: Queryer,
  actorId: string,
  requested: unknown,
  roles: TenantRole[],
): Promise<string> {
  const tenant = requested === undefined || requested === null
    ? null : parseUuid(requested, "tenantId");
  const rows = (await db.query<{ tenant_id: string }>(
    `SELECT tenant_id FROM monitor.members WHERE user_id = $1 AND role = ANY($2::text[])
       AND ($3::uuid IS NULL OR tenant_id = $3) ORDER BY tenant_id`, [actorId, roles, tenant],
  )).rows;
  if (!rows.length) throw new HttpError(403, "Sem autorização para esta empresa.");
  if (rows.length > 1) throw new HttpError(400, "Informe a empresa (tenantId).");
  return rows[0].tenant_id;
}

export async function assertTenantAdmin(client: PoolClient, actorId: string, tenantId: string): Promise<void> {
  const result = await client.query(
    `SELECT tenant_id FROM monitor.members WHERE tenant_id = $1 AND user_id = $2
       AND role = 'admin' FOR SHARE`, [tenantId, actorId]);
  if (!result.rows.length) throw new HttpError(403, "Sem autorização para esta empresa.");
}

export async function assertTenantCustomer(client: PoolClient, tenantId: string, userId: string): Promise<void> {
  const result = await client.query(
    `SELECT user_id FROM monitor.members WHERE tenant_id = $1 AND user_id = $2
       AND role = 'cliente' FOR UPDATE`, [tenantId, userId]);
  if (!result.rows.length) throw new HttpError(404, "Cliente não encontrado nesta empresa.");
}

export async function assertTenantPlants(client: PoolClient, tenantId: string, plantIds: string[]): Promise<void> {
  if (!plantIds.length) return;
  const result = await client.query(
    `SELECT id FROM monitor.plants WHERE tenant_id = $1 AND id = ANY($2::uuid[]) FOR SHARE`,
    [tenantId, plantIds]);
  if (result.rows.length !== plantIds.length) throw new HttpError(403, "Uma ou mais usinas não pertencem a esta empresa.");
}
