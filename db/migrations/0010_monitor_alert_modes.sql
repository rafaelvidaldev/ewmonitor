-- Tenant-wide mode: active by default, independent of individual notification settings
-- and frontend-local alert visibility.
ALTER TABLE monitor.tenants
  ADD COLUMN IF NOT EXISTS alert_generation_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS alert_notifications_enabled boolean NOT NULL DEFAULT true;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'monitor' AND t.relname = 'tenants'
      AND c.conname = 'monitor_alert_mode_consistent'
  ) THEN
    ALTER TABLE monitor.tenants ADD CONSTRAINT monitor_alert_mode_consistent
      CHECK (alert_generation_enabled OR NOT alert_notifications_enabled);
  END IF;
END
$$;

-- A durable audit trail for changes to company-wide incident delivery.
CREATE TABLE IF NOT EXISTS monitor.alert_mode_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES monitor.tenants(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  previous_generation_enabled boolean NOT NULL,
  previous_notifications_enabled boolean NOT NULL,
  generation_enabled boolean NOT NULL,
  notifications_enabled boolean NOT NULL,
  CHECK (generation_enabled OR NOT notifications_enabled)
);
ALTER TABLE monitor.alert_mode_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON monitor.alert_mode_audit FROM PUBLIC, monitor_app;
CREATE INDEX IF NOT EXISTS idx_monitor_alert_mode_audit_tenant_time
  ON monitor.alert_mode_audit (tenant_id, changed_at DESC);
