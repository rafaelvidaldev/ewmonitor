-- Atomic TTL-based distributed lock for the telemetry collector.
-- Unlike session-level pg_advisory_lock, this works safely across Neon PgBouncer
-- transaction pooling and auto-heals if a serverless invocation times out or crashes.
CREATE TABLE IF NOT EXISTS monitor.collector_leases (
  lock_key text PRIMARY KEY,
  owner_id text NOT NULL,
  locked_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz NOT NULL
);

ALTER TABLE monitor.collector_leases ENABLE ROW LEVEL SECURITY;
