# API / tenant security notes

- Customer create/edit/delete/link checks the acting administrator, customer membership and **every** selected plant in the same company. Membership/link/profile writes are grouped in a single DB transaction. The global Neon Auth profile of a customer linked in multiple tenants cannot be changed by one tenant administrator. Auth creation is remote; on subsequent DB failure the API reports incomplete enrollment for support instead of deleting a possibly preexisting remote identity.
- Manual collection is scoped to one staff-authorized tenant via `POST /api/collect-now`. `tenantId` can be omitted only when just one staff tenant exists. `force` defaults to false; only admins can explicitly set true. The collector must keep independent scopes and enforce provider cooldowns.
- Manufacturer endpoints must use an allowlisted official HTTPS API host/path, including existing saved accounts on runtime use. Redirects are not followed. The allowlist is in `src/services/provider-egress.ts`. New official region/endpoints require a reviewed source change; no arbitrary IPs/URLs.
- JSON request body max 128 KiB. Invalid/malformed/oversized requests have 400/413, and internal errors use non-sensitive messages with `x-request-id`. Health does not expose DB names/users, auth URLs or keys. Configure exact permitted browser origins in `CORS_ALLOWED_ORIGINS` or `APP_ORIGIN`; trusted Vercel deployment domains are also recognized from environment.
- Auth web refresh credential stays in an HttpOnly cookie; native requests without a browser Origin use their existing SecureStore flow. Push token registration transfers the installation subscription atomically to the current authenticated account; DELETE `/api/push-tokens` revokes the caller's token link on logout.
- The `telemetry` payload is additive v2 in plants list/live and in latestReading of detail. Existing scalar v1 fields remain. Provider name fallback returns only a manufacturer type after explicit plant/tenant access check. Never copy raw manufacturer payload into list responses.

## Migration preflight and staging

Apply 0010 (global alert mode) and 0011 (tenant customer-link integrity) before relying on the new rules in production. The latter does not delete existing data, but a pre-existing customer link with no matching customer membership in the plant's tenant no longer grants visibility. Assess aggregated counts first; investigate anomalous links offline without disclosing identifiers in CI logs:

```sql
SELECT count(*) AS invalid_links
FROM monitor.plant_customers pc
JOIN monitor.plants p ON p.id = pc.plant_id
WHERE NOT EXISTS (
  SELECT 1 FROM monitor.members m
  WHERE m.tenant_id = p.tenant_id AND m.user_id = pc.user_id AND m.role = 'cliente'
);
```

Do not auto-assign memberships to repair anomalous associations. Resolve legitimate links through a verified tenant admin; invalid cross-tenant links must remain inaccessible. Run `db/tests/tenant_link_isolation_test.sql` alongside existing RLS checks **only on an isolated test database**. These tests use synthetic data and rollback. Verify HTTP API with `npm test -- src/http/__tests__/security.test.ts src/services/__tests__/provider-egress.test.ts`.
