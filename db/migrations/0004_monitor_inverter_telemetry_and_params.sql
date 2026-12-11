-- 0004_monitor_inverter_telemetry_and_params.sql
-- Adds per-inverter MPPT/string telemetry, manual MPPT connected configuration,
-- and persisted per-tenant alert/diagnostics parameters with RLS.

CREATE TABLE IF NOT EXISTS monitor.inverter_readings (
  device_id uuid NOT NULL REFERENCES monitor.devices(id) ON DELETE CASCADE,
  plant_id uuid NOT NULL REFERENCES monitor.plants(id) ON DELETE CASCADE,
  ts timestamptz NOT NULL,
  ac_power_w numeric(12, 2),
  dc_power_w numeric(12, 2),
  temperature_c numeric(6, 2),
  efficiency_pct numeric(6, 2),
  grid_voltage_v numeric(8, 2),
  mppts jsonb NOT NULL DEFAULT '[]'::jsonb,
  raw jsonb,
  PRIMARY KEY (device_id, ts)
);

CREATE INDEX IF NOT EXISTS idx_monitor_inverter_readings_device_ts_desc
  ON monitor.inverter_readings (device_id, ts DESC);

CREATE INDEX IF NOT EXISTS idx_monitor_inverter_readings_plant_ts_desc
  ON monitor.inverter_readings (plant_id, ts DESC);

CREATE TABLE IF NOT EXISTS monitor.device_mppt_config (
  device_id uuid NOT NULL REFERENCES monitor.devices(id) ON DELETE CASCADE,
  mppt_index integer NOT NULL CHECK (mppt_index >= 1 AND mppt_index <= 64),
  connected boolean NOT NULL DEFAULT true,
  label text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, mppt_index)
);

CREATE TABLE IF NOT EXISTS monitor.tenant_alert_params (
  tenant_id uuid PRIMARY KEY REFERENCES monitor.tenants(id) ON DELETE CASCADE,
  params jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Extend 90-day retention function to also purge old inverter_readings
CREATE OR REPLACE FUNCTION monitor.purge_old_readings(
  p_retention interval DEFAULT interval '90 days'
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = monitor, pg_catalog
AS $$
DECLARE
  v_deleted_plant bigint;
  v_deleted_inv bigint;
BEGIN
  DELETE FROM monitor.readings
  WHERE ts < now() - p_retention;
  GET DIAGNOSTICS v_deleted_plant = ROW_COUNT;

  DELETE FROM monitor.inverter_readings
  WHERE ts < now() - p_retention;
  GET DIAGNOSTICS v_deleted_inv = ROW_COUNT;

  RETURN v_deleted_plant + v_deleted_inv;
END;
$$;

-- RLS on all 3 new tables
ALTER TABLE monitor.inverter_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitor.device_mppt_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitor.tenant_alert_params ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON monitor.inverter_readings FROM PUBLIC;
REVOKE ALL ON monitor.device_mppt_config FROM PUBLIC;
REVOKE ALL ON monitor.tenant_alert_params FROM PUBLIC;

GRANT SELECT ON monitor.inverter_readings TO monitor_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON monitor.device_mppt_config TO monitor_app;
GRANT SELECT, INSERT, UPDATE ON monitor.tenant_alert_params TO monitor_app;

DROP POLICY IF EXISTS inverter_readings_select ON monitor.inverter_readings;
CREATE POLICY inverter_readings_select ON monitor.inverter_readings
  FOR SELECT TO monitor_app
  USING (monitor.has_plant_access(plant_id));

DROP POLICY IF EXISTS device_mppt_config_select ON monitor.device_mppt_config;
CREATE POLICY device_mppt_config_select ON monitor.device_mppt_config
  FOR SELECT TO monitor_app
  USING (
    EXISTS (
      SELECT 1 FROM monitor.devices d
      WHERE d.id = device_mppt_config.device_id
        AND monitor.has_plant_access(d.plant_id)
    )
  );

DROP POLICY IF EXISTS device_mppt_config_staff_write ON monitor.device_mppt_config;
CREATE POLICY device_mppt_config_staff_write ON monitor.device_mppt_config
  FOR ALL TO monitor_app
  USING (
    EXISTS (
      SELECT 1
      FROM monitor.devices d
      JOIN monitor.plants p ON p.id = d.plant_id
      WHERE d.id = device_mppt_config.device_id
        AND monitor.is_tenant_staff(p.tenant_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM monitor.devices d
      JOIN monitor.plants p ON p.id = d.plant_id
      WHERE d.id = device_mppt_config.device_id
        AND monitor.is_tenant_staff(p.tenant_id)
    )
  );

DROP POLICY IF EXISTS tenant_alert_params_staff_select ON monitor.tenant_alert_params;
CREATE POLICY tenant_alert_params_staff_select ON monitor.tenant_alert_params
  FOR SELECT TO monitor_app
  USING (monitor.is_tenant_staff(tenant_id));

DROP POLICY IF EXISTS tenant_alert_params_admin_write ON monitor.tenant_alert_params;
CREATE POLICY tenant_alert_params_admin_write ON monitor.tenant_alert_params
  FOR ALL TO monitor_app
  USING (monitor.is_tenant_admin(tenant_id))
  WITH CHECK (monitor.is_tenant_admin(tenant_id));
