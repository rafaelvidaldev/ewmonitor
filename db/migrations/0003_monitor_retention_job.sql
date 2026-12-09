-- 0003_monitor_retention_job.sql
-- Retention helper + pg_cron scheduling (90-day retention for monitor.readings).
-- On Neon computes where pg_cron is not preloaded, call `SELECT monitor.purge_old_readings();`
-- from a scheduled Neon Function Trigger (Etapa 4).

CREATE OR REPLACE FUNCTION monitor.purge_old_readings(
  p_retention interval DEFAULT interval '90 days'
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = monitor, pg_catalog
AS $$
DECLARE
  v_deleted bigint;
BEGIN
  DELETE FROM monitor.readings
  WHERE ts < now() - p_retention;

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION monitor.purge_old_readings(interval) FROM PUBLIC;
REVOKE ALL ON FUNCTION monitor.purge_old_readings(interval) FROM monitor_app;

-- Try to enable pg_cron and schedule daily purge at 03:00 UTC if supported on this compute
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;

  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    PERFORM cron.unschedule(jobid)
    FROM cron.job
    WHERE jobname = 'monitor_purge_old_readings';

    PERFORM cron.schedule(
      'monitor_purge_old_readings',
      '0 3 * * *',
      'SELECT monitor.purge_old_readings(interval ''90 days'');'
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron not enabled on this Neon compute (%). Schedule SELECT monitor.purge_old_readings() via Neon Function Trigger.', SQLERRM;
END
$$;
