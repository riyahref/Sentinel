CREATE TABLE IF NOT EXISTS error_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  occurred_at TIMESTAMPTZ NOT NULL,
  route TEXT,
  message TEXT NOT NULL,
  stack_trace TEXT
);

CREATE INDEX IF NOT EXISTS idx_error_events_service_id_occurred_at ON error_events (service_id, occurred_at);
