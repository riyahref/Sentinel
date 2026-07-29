CREATE TABLE IF NOT EXISTS checks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  checked_at TIMESTAMPTZ NOT NULL,
  status_code INTEGER,
  latency_ms INTEGER NOT NULL,
  success BOOLEAN NOT NULL,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_checks_service_id_checked_at ON checks(service_id, checked_at);

-- Idempotency constraint to prevent duplicate ingestion of the same check result
ALTER TABLE checks DROP CONSTRAINT IF EXISTS unique_service_checked_at;
ALTER TABLE checks ADD CONSTRAINT unique_service_checked_at UNIQUE (service_id, checked_at);
