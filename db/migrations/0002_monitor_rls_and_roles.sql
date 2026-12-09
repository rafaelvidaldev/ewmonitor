-- 0002_monitor_rls_and_roles.sql
-- Row Level Security policies and least-privilege role for schema `monitor`.
-- Backend sets `SET LOCAL ROLE monitor_app; SET LOCAL app.user_id = '<uuid>';`
-- per authenticated request transaction.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'monitor_app') THEN
    CREATE ROLE monitor_app NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;

-- Allow current database owner to switch into monitor_app via SET LOCAL ROLE
DO $$
BEGIN
  EXECUTE format('GRANT monitor_app TO %I', current_user);
END
$$;

-- Helper functions (SECURITY DEFINER to avoid recursive RLS evaluation)
CREATE OR REPLACE FUNCTION monitor.current_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION monitor.is_tenant_admin(p_tenant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = monitor, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM monitor.members m
    WHERE m.tenant_id = p_tenant_id
      AND m.user_id = monitor.current_user_id()
      AND m.role = 'admin'
  );
$$;

CREATE OR REPLACE FUNCTION monitor.is_tenant_staff(p_tenant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = monitor, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM monitor.members m
    WHERE m.tenant_id = p_tenant_id
      AND m.user_id = monitor.current_user_id()
      AND m.role IN ('admin', 'tecnico')
  );
$$;

CREATE OR REPLACE FUNCTION monitor.has_plant_access(p_plant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = monitor, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM monitor.plants p
    WHERE p.id = p_plant_id
      AND (
        EXISTS (
          SELECT 1
          FROM monitor.members m
          WHERE m.tenant_id = p.tenant_id
            AND m.user_id = monitor.current_user_id()
            AND m.role IN ('admin', 'tecnico')
        )
        OR EXISTS (
          SELECT 1
          FROM monitor.plant_customers pc
          WHERE pc.plant_id = p.id
            AND pc.user_id = monitor.current_user_id()
        )
      )
  );
$$;

-- Enable RLS on EVERY table in schema `monitor`
ALTER TABLE monitor.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitor.provider_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitor.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitor.provider_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitor.plants ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitor.plant_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitor.devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitor.readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitor.energy_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitor.alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitor.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitor.push_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitor.alert_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitor.integration_logs ENABLE ROW LEVEL SECURITY;

-- Grants: revoke public, grant minimal required privileges to monitor_app
REVOKE ALL ON SCHEMA monitor FROM PUBLIC;
GRANT USAGE ON SCHEMA monitor TO monitor_app;

REVOKE ALL ON ALL TABLES IN SCHEMA monitor FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA monitor FROM monitor_app;

-- provider_secrets: NO grants to monitor_app (service role only!)
GRANT SELECT ON monitor.tenants TO monitor_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON monitor.members TO monitor_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON monitor.provider_accounts TO monitor_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON monitor.plants TO monitor_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON monitor.plant_customers TO monitor_app;
GRANT SELECT ON monitor.devices TO monitor_app;
GRANT SELECT ON monitor.readings TO monitor_app;
GRANT SELECT ON monitor.energy_daily TO monitor_app;
GRANT SELECT, UPDATE ON monitor.alerts TO monitor_app;
GRANT SELECT ON monitor.notifications TO monitor_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON monitor.push_tokens TO monitor_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON monitor.alert_settings TO monitor_app;
GRANT SELECT ON monitor.integration_logs TO monitor_app;

GRANT EXECUTE ON FUNCTION monitor.current_user_id() TO monitor_app;
GRANT EXECUTE ON FUNCTION monitor.is_tenant_admin(uuid) TO monitor_app;
GRANT EXECUTE ON FUNCTION monitor.is_tenant_staff(uuid) TO monitor_app;
GRANT EXECUTE ON FUNCTION monitor.has_plant_access(uuid) TO monitor_app;

-- ============================================================
-- POLICIES
-- ============================================================

-- tenants: any member of the tenant can read its tenant row
DROP POLICY IF EXISTS tenants_select ON monitor.tenants;
CREATE POLICY tenants_select ON monitor.tenants
  FOR SELECT TO monitor_app
  USING (
    EXISTS (
      SELECT 1 FROM monitor.members m
      WHERE m.tenant_id = tenants.id
        AND m.user_id = monitor.current_user_id()
    )
  );

-- members: user reads own membership; staff reads all members of own tenant; admin manages
DROP POLICY IF EXISTS members_select ON monitor.members;
CREATE POLICY members_select ON monitor.members
  FOR SELECT TO monitor_app
  USING (
    user_id = monitor.current_user_id()
    OR monitor.is_tenant_staff(tenant_id)
  );

DROP POLICY IF EXISTS members_admin_write ON monitor.members;
CREATE POLICY members_admin_write ON monitor.members
  FOR ALL TO monitor_app
  USING (monitor.is_tenant_admin(tenant_id))
  WITH CHECK (monitor.is_tenant_admin(tenant_id));

-- provider_accounts: ONLY tenant admin
DROP POLICY IF EXISTS provider_accounts_admin_all ON monitor.provider_accounts;
CREATE POLICY provider_accounts_admin_all ON monitor.provider_accounts
  FOR ALL TO monitor_app
  USING (monitor.is_tenant_admin(tenant_id))
  WITH CHECK (monitor.is_tenant_admin(tenant_id));

-- integration_logs: ONLY tenant admin (via provider_account -> tenant)
DROP POLICY IF EXISTS integration_logs_admin_select ON monitor.integration_logs;
CREATE POLICY integration_logs_admin_select ON monitor.integration_logs
  FOR SELECT TO monitor_app
  USING (
    EXISTS (
      SELECT 1
      FROM monitor.provider_accounts pa
      WHERE pa.id = integration_logs.provider_account_id
        AND monitor.is_tenant_admin(pa.tenant_id)
    )
  );

-- plants: customer reads linked plants; staff reads all tenant plants; admin manages
DROP POLICY IF EXISTS plants_select ON monitor.plants;
CREATE POLICY plants_select ON monitor.plants
  FOR SELECT TO monitor_app
  USING (monitor.has_plant_access(id));

DROP POLICY IF EXISTS plants_admin_write ON monitor.plants;
CREATE POLICY plants_admin_write ON monitor.plants
  FOR ALL TO monitor_app
  USING (monitor.is_tenant_admin(tenant_id))
  WITH CHECK (monitor.is_tenant_admin(tenant_id));

-- plant_customers: customer reads own links; staff reads tenant links; admin manages
DROP POLICY IF EXISTS plant_customers_select ON monitor.plant_customers;
CREATE POLICY plant_customers_select ON monitor.plant_customers
  FOR SELECT TO monitor_app
  USING (
    user_id = monitor.current_user_id()
    OR EXISTS (
      SELECT 1 FROM monitor.plants p
      WHERE p.id = plant_customers.plant_id
        AND monitor.is_tenant_staff(p.tenant_id)
    )
  );

DROP POLICY IF EXISTS plant_customers_admin_write ON monitor.plant_customers;
CREATE POLICY plant_customers_admin_write ON monitor.plant_customers
  FOR ALL TO monitor_app
  USING (
    EXISTS (
      SELECT 1 FROM monitor.plants p
      WHERE p.id = plant_customers.plant_id
        AND monitor.is_tenant_admin(p.tenant_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM monitor.plants p
      WHERE p.id = plant_customers.plant_id
        AND monitor.is_tenant_admin(p.tenant_id)
    )
  );

-- devices: readable if user has access to the plant
DROP POLICY IF EXISTS devices_select ON monitor.devices;
CREATE POLICY devices_select ON monitor.devices
  FOR SELECT TO monitor_app
  USING (monitor.has_plant_access(plant_id));

-- readings: readable if user has access to the plant
DROP POLICY IF EXISTS readings_select ON monitor.readings;
CREATE POLICY readings_select ON monitor.readings
  FOR SELECT TO monitor_app
  USING (monitor.has_plant_access(plant_id));

-- energy_daily: readable if user has access to the plant
DROP POLICY IF EXISTS energy_daily_select ON monitor.energy_daily;
CREATE POLICY energy_daily_select ON monitor.energy_daily
  FOR SELECT TO monitor_app
  USING (monitor.has_plant_access(plant_id));

-- alerts: customer reads alerts of linked plants; staff reads all tenant alerts (including regional where plant_id IS NULL) and can acknowledge/resolve
DROP POLICY IF EXISTS alerts_select ON monitor.alerts;
CREATE POLICY alerts_select ON monitor.alerts
  FOR SELECT TO monitor_app
  USING (
    monitor.is_tenant_staff(tenant_id)
    OR (plant_id IS NOT NULL AND monitor.has_plant_access(plant_id))
  );

DROP POLICY IF EXISTS alerts_staff_update ON monitor.alerts;
CREATE POLICY alerts_staff_update ON monitor.alerts
  FOR UPDATE TO monitor_app
  USING (monitor.is_tenant_staff(tenant_id))
  WITH CHECK (monitor.is_tenant_staff(tenant_id));

-- notifications: user reads own notifications; staff reads tenant alert notifications
DROP POLICY IF EXISTS notifications_select ON monitor.notifications;
CREATE POLICY notifications_select ON monitor.notifications
  FOR SELECT TO monitor_app
  USING (
    user_id = monitor.current_user_id()
    OR EXISTS (
      SELECT 1 FROM monitor.alerts a
      WHERE a.id = notifications.alert_id
        AND monitor.is_tenant_staff(a.tenant_id)
    )
  );

-- push_tokens: user reads and writes ONLY their own tokens
DROP POLICY IF EXISTS push_tokens_self_all ON monitor.push_tokens;
CREATE POLICY push_tokens_self_all ON monitor.push_tokens
  FOR ALL TO monitor_app
  USING (user_id = monitor.current_user_id())
  WITH CHECK (user_id = monitor.current_user_id());

-- alert_settings: user reads and writes ONLY their own settings
DROP POLICY IF EXISTS alert_settings_self_all ON monitor.alert_settings;
CREATE POLICY alert_settings_self_all ON monitor.alert_settings
  FOR ALL TO monitor_app
  USING (user_id = monitor.current_user_id())
  WITH CHECK (user_id = monitor.current_user_id());
