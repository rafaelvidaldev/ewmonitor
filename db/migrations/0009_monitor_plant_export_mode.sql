-- Optional technician-confirmed metadata. Unknown is NULL; zero export is never inferred from a zero power sample.
ALTER TABLE monitor.plants
  ADD COLUMN IF NOT EXISTS export_mode text
    CHECK (export_mode IN ('unrestricted', 'zero_export', 'limited'));
COMMENT ON COLUMN monitor.plants.export_mode IS 'Confirmed export configuration, not an inverter command. NULL = unknown.';
