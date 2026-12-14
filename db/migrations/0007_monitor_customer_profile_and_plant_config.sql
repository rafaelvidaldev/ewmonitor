-- Customer contact/tariff metadata and per-plant system/property/meter configuration
-- for the Clareza 3D customer app and staff management panel.

ALTER TABLE monitor.members
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS tariff_brl numeric(8, 4),
  ADD COLUMN IF NOT EXISTS notes text;

ALTER TABLE monitor.plants
  ADD COLUMN IF NOT EXISTS property_type text NOT NULL DEFAULT 'casa'
    CHECK (property_type IN ('casa', 'solo', 'galpao')),
  ADD COLUMN IF NOT EXISTS system_type text NOT NULL DEFAULT 'on_grid'
    CHECK (system_type IN ('on_grid', 'hybrid', 'micro')),
  ADD COLUMN IF NOT EXISTS has_meter boolean;

-- Backfill system_type from existing kind / has_battery flags
UPDATE monitor.plants
SET system_type = 'hybrid'
WHERE (kind = 'hybrid' OR has_battery = true) AND system_type = 'on_grid';
