-- 0008_monitor_collector_optimization.sql
-- Stores manufacturer numeric dev_type_id on devices (eliminating redundant Huawei
-- getDevList calls that hit rate limits) and encrypted session tokens inside
-- monitor.provider_secrets (service-role only) so 5-minute runs reuse sessions.

ALTER TABLE monitor.devices
  ADD COLUMN IF NOT EXISTS dev_type_id integer;

ALTER TABLE monitor.provider_secrets
  ADD COLUMN IF NOT EXISTS encrypted_session text,
  ADD COLUMN IF NOT EXISTS session_updated_at timestamptz;

-- Backfill Huawei dev_type_id from existing collected raw payloads in monitor.readings
WITH latest_huawei_raw AS (
  SELECT DISTINCT ON (d_elem->'kpi'->>'devId')
    p.id AS plant_id,
    d_elem->'kpi'->>'devId' AS provider_device_id,
    NULLIF(d_elem->>'devTypeId', '')::integer AS dev_type_id
  FROM monitor.readings r
  JOIN monitor.plants p ON p.id = r.plant_id
  JOIN monitor.provider_accounts pa ON pa.id = p.provider_account_id
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(r.raw->'devices', '[]'::jsonb)) AS d_elem
  WHERE pa.provider = 'huawei'
    AND jsonb_typeof(r.raw->'devices') = 'array'
    AND (d_elem->>'devTypeId') ~ '^\d+$'
    AND (d_elem->'kpi'->>'devId') IS NOT NULL
  ORDER BY d_elem->'kpi'->>'devId', r.ts DESC
)
UPDATE monitor.devices d
SET dev_type_id = l.dev_type_id
FROM latest_huawei_raw l
WHERE d.plant_id = l.plant_id
  AND d.provider_device_id = l.provider_device_id
  AND d.dev_type_id IS NULL
  AND l.dev_type_id IS NOT NULL;

-- Safe fallback for Huawei devices without a recent raw payload
UPDATE monitor.devices d
SET dev_type_id = CASE
  WHEN d.kind = 'battery' THEN 39
  WHEN d.kind = 'meter' THEN 47
  WHEN d.kind = 'inverter' AND COALESCE(d.model, '') ~* '(330KTL|100KTL|110KTL|M2|M3|H1|H0)' THEN 1
  WHEN d.kind = 'inverter' THEN 38
  ELSE NULL
END
FROM monitor.plants p
JOIN monitor.provider_accounts pa ON pa.id = p.provider_account_id
WHERE d.plant_id = p.id
  AND pa.provider = 'huawei'
  AND d.dev_type_id IS NULL;
