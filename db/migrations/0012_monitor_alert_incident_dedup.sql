-- Preserve incident history when adding a regional concurrency guard.
-- Duplicate unresolved regional rows for the same tenant and normalized city
-- represented one occurrence; retain acknowledged/oldest and resolve aliases
-- without sending a recovery notification or removing any historical record.
WITH ranked AS (
  SELECT id, row_number() OVER (
    PARTITION BY tenant_id, lower(btrim(data->>'city'))
    ORDER BY (status = 'reconhecido') DESC, opened_at, id
  ) AS n
  FROM monitor.alerts
  WHERE type = 'regional_outage' AND plant_id IS NULL
    AND status <> 'resolvido'
    AND nullif(btrim(data->>'city'), '') IS NOT NULL
)
UPDATE monitor.alerts a
SET status = 'resolvido',
    resolved_at = COALESCE(a.resolved_at, now()),
    data = a.data || jsonb_build_object('resolutionReason', 'duplicate_regional_incident')
FROM ranked r
WHERE a.id = r.id AND r.n > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_monitor_alerts_one_region_per_city
ON monitor.alerts (tenant_id, lower(btrim(data->>'city')))
WHERE type = 'regional_outage' AND plant_id IS NULL AND status <> 'resolvido'
  AND nullif(btrim(data->>'city'), '') IS NOT NULL;

-- The original plant/type index treated all MPPT inputs of a plant as the
-- same incident. Preserve ordinary plant uniqueness, with separate keys for
-- each device + MPPT input. Existing broad uniqueness guarantees no conflict
-- in the narrower unique index during migration.
CREATE UNIQUE INDEX IF NOT EXISTS idx_monitor_alerts_one_unresolved_per_mppt
ON monitor.alerts (plant_id, type, (COALESCE(data->>'deviceId', '')), (COALESCE(data->>'mpptIndex', '')))
WHERE status <> 'resolvido' AND plant_id IS NOT NULL
  AND type IN ('string_loss', 'string_deviation');

DROP INDEX IF EXISTS monitor.idx_monitor_alerts_one_unresolved_per_plant_type;
CREATE UNIQUE INDEX idx_monitor_alerts_one_unresolved_per_plant_type
ON monitor.alerts (plant_id, type)
WHERE status <> 'resolvido' AND plant_id IS NOT NULL
  AND type NOT IN ('string_loss', 'string_deviation');

-- Latest owner lookup protects against tokens previously reused on another
-- account. Registration now moves the token, but old duplicate rows can remain
-- until the next registration; this index supports the defensive query.
CREATE INDEX IF NOT EXISTS idx_monitor_push_tokens_latest_owner
ON monitor.push_tokens (expo_token, updated_at DESC, user_id DESC);
