-- Add 'intelbras' (Intelbras Solar Plus) to monitor.provider_accounts.provider check constraint

DO $$
DECLARE
  con_name text;
BEGIN
  SELECT c.conname INTO con_name
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'monitor'
    AND t.relname = 'provider_accounts'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%provider%'
  LIMIT 1;

  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE monitor.provider_accounts DROP CONSTRAINT %I', con_name);
  END IF;
END $$;

ALTER TABLE monitor.provider_accounts
  ADD CONSTRAINT provider_accounts_provider_check
  CHECK (provider IN ('huawei', 'foxess', 'fronius', 'hoymiles', 'intelbras'));
