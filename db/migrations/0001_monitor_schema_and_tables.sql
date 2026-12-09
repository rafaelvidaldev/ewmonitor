-- 0001_monitor_schema_and_tables.sql
-- EnergieWende Solar Monitoring (Neon Lakebase Postgres)
-- Isolated schema `monitor`; never touches existing schemas.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS monitor;

-- Tenants (integrators/companies, e.g. EnergieWende)
CREATE TABLE IF NOT EXISTS monitor.tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Encrypted provider credentials (replaces Supabase Vault on Neon).
-- Service-role only: zero grants and zero RLS policies for app roles.
CREATE TABLE IF NOT EXISTS monitor.provider_secrets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  encrypted_payload text NOT NULL,
  key_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 1. Members (tenant_id, user_id, role: admin | tecnico | cliente)
CREATE TABLE IF NOT EXISTS monitor.members (
  tenant_id uuid NOT NULL REFERENCES monitor.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES neon_auth."user"(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin', 'tecnico', 'cliente')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_monitor_members_user_id
  ON monitor.members (user_id);

-- 2. Provider accounts (credentials stored only in monitor.provider_secrets)
CREATE TABLE IF NOT EXISTS monitor.provider_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES monitor.tenants(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('huawei', 'foxess', 'fronius', 'hoymiles')),
  label text NOT NULL,
  base_url text,
  vault_secret_id uuid REFERENCES monitor.provider_secrets(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'erro', 'limite')),
  last_ok_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_monitor_provider_accounts_tenant
  ON monitor.provider_accounts (tenant_id);

-- 3. Plants
CREATE TABLE IF NOT EXISTS monitor.plants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES monitor.tenants(id) ON DELETE CASCADE,
  provider_account_id uuid NOT NULL REFERENCES monitor.provider_accounts(id) ON DELETE RESTRICT,
  provider_plant_id text NOT NULL,
  name text NOT NULL,
  kwp numeric(10, 3),
  kind text NOT NULL DEFAULT 'on_grid' CHECK (kind IN ('on_grid', 'hybrid')),
  has_battery boolean NOT NULL DEFAULT false,
  city text,
  lat double precision,
  lng double precision,
  timezone text NOT NULL DEFAULT 'America/Sao_Paulo',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider_account_id, provider_plant_id)
);

CREATE INDEX IF NOT EXISTS idx_monitor_plants_tenant_active
  ON monitor.plants (tenant_id, active);

CREATE INDEX IF NOT EXISTS idx_monitor_plants_city
  ON monitor.plants (tenant_id, city)
  WHERE active = true;

-- 4. Plant <-> Customer (N:N)
CREATE TABLE IF NOT EXISTS monitor.plant_customers (
  plant_id uuid NOT NULL REFERENCES monitor.plants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES neon_auth."user"(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (plant_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_monitor_plant_customers_user
  ON monitor.plant_customers (user_id);

-- 5. Devices
CREATE TABLE IF NOT EXISTS monitor.devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plant_id uuid NOT NULL REFERENCES monitor.plants(id) ON DELETE CASCADE,
  provider_device_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('inverter', 'battery', 'meter', 'other')),
  model text,
  serial text,
  UNIQUE (plant_id, provider_device_id)
);

CREATE INDEX IF NOT EXISTS idx_monitor_devices_plant
  ON monitor.devices (plant_id);

-- 6. Readings (PK (plant_id, ts), index (plant_id, ts desc))
CREATE TABLE IF NOT EXISTS monitor.readings (
  plant_id uuid NOT NULL REFERENCES monitor.plants(id) ON DELETE CASCADE,
  ts timestamptz NOT NULL,
  pv_w numeric(12, 2),
  load_w numeric(12, 2),
  grid_w numeric(12, 2),
  battery_w numeric(12, 2),
  battery_soc numeric(5, 2),
  grid_voltage_v numeric(8, 2),
  grid_status text NOT NULL DEFAULT 'unknown' CHECK (grid_status IN ('on', 'off', 'unknown')),
  work_mode text NOT NULL DEFAULT 'unknown' CHECK (work_mode IN ('normal', 'backup', 'offline', 'fault', 'unknown')),
  raw jsonb,
  PRIMARY KEY (plant_id, ts)
);

CREATE INDEX IF NOT EXISTS idx_monitor_readings_plant_ts_desc
  ON monitor.readings (plant_id, ts DESC);

CREATE INDEX IF NOT EXISTS idx_monitor_readings_ts
  ON monitor.readings (ts);

-- 7. Energy daily
CREATE TABLE IF NOT EXISTS monitor.energy_daily (
  plant_id uuid NOT NULL REFERENCES monitor.plants(id) ON DELETE CASCADE,
  day date NOT NULL,
  generated_kwh numeric(12, 3),
  consumed_kwh numeric(12, 3),
  exported_kwh numeric(12, 3),
  imported_kwh numeric(12, 3),
  PRIMARY KEY (plant_id, day)
);

-- 8. Alerts (partial unique index: at most one unresolved alert per (plant_id, type))
CREATE TABLE IF NOT EXISTS monitor.alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES monitor.tenants(id) ON DELETE CASCADE,
  plant_id uuid REFERENCES monitor.plants(id) ON DELETE CASCADE,
  type text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('info', 'media', 'alta')),
  status text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'reconhecido', 'resolvido')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  data jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_monitor_alerts_one_unresolved_per_plant_type
  ON monitor.alerts (plant_id, type)
  WHERE status <> 'resolvido' AND plant_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_monitor_alerts_tenant_status
  ON monitor.alerts (tenant_id, status, opened_at DESC);

CREATE INDEX IF NOT EXISTS idx_monitor_alerts_plant_status
  ON monitor.alerts (plant_id, status, opened_at DESC);

-- 9. Notifications
CREATE TABLE IF NOT EXISTS monitor.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id uuid NOT NULL REFERENCES monitor.alerts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES neon_auth."user"(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('push', 'whatsapp')),
  sent_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL,
  error text
);

CREATE INDEX IF NOT EXISTS idx_monitor_notifications_alert
  ON monitor.notifications (alert_id);

CREATE INDEX IF NOT EXISTS idx_monitor_notifications_user
  ON monitor.notifications (user_id, sent_at DESC);

-- 10. Push tokens
CREATE TABLE IF NOT EXISTS monitor.push_tokens (
  user_id uuid NOT NULL REFERENCES neon_auth."user"(id) ON DELETE CASCADE,
  expo_token text NOT NULL,
  platform text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, expo_token)
);

-- 11. Alert settings
CREATE TABLE IF NOT EXISTS monitor.alert_settings (
  user_id uuid NOT NULL REFERENCES neon_auth."user"(id) ON DELETE CASCADE,
  type text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  quiet_start time,
  quiet_end time,
  PRIMARY KEY (user_id, type)
);

-- 12. Integration logs
CREATE TABLE IF NOT EXISTS monitor.integration_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_account_id uuid NOT NULL REFERENCES monitor.provider_accounts(id) ON DELETE CASCADE,
  ts timestamptz NOT NULL DEFAULT now(),
  endpoint text NOT NULL,
  ok boolean NOT NULL,
  http_status integer,
  message text
);

CREATE INDEX IF NOT EXISTS idx_monitor_integration_logs_account_ts
  ON monitor.integration_logs (provider_account_id, ts DESC);
