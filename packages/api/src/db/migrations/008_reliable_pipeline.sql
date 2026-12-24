-- First, so that deleting a service at the same moment waits instead of causing a deadlock.
LOCK TABLE services IN SHARE ROW EXCLUSIVE MODE;

ALTER TABLE checks ADD COLUMN error_code TEXT;

CREATE TABLE check_schedules (
  service_id UUID PRIMARY KEY REFERENCES services(id) ON DELETE CASCADE,
  next_check_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_claimed_at TIMESTAMPTZ,
  last_claimed_by TEXT
);
CREATE INDEX idx_check_schedules_due ON check_schedules (next_check_at);
INSERT INTO check_schedules (service_id, next_check_at)
SELECT id, now() + random() * make_interval(secs => LEAST(check_interval_seconds, 60)) FROM services;

ALTER TABLE alert_rules
  ADD COLUMN recovery_count INTEGER NOT NULL DEFAULT 1 CHECK (recovery_count BETWEEN 1 AND 20),
  ADD COLUMN archived_at TIMESTAMPTZ,
  ADD CONSTRAINT alert_rules_archived_disabled CHECK (archived_at IS NULL OR NOT enabled);
ALTER TABLE incidents
  ADD COLUMN acknowledged_at TIMESTAMPTZ,
  ADD COLUMN acknowledged_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN resolution TEXT CHECK (resolution IN ('recovered','rule_disabled','rule_archived')),
  ADD COLUMN rule_snapshot JSONB,
  ADD COLUMN healthy_streak INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN last_evaluated_check_at TIMESTAMPTZ,
  DROP CONSTRAINT incidents_rule_id_fkey,
  ADD CONSTRAINT incidents_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES alert_rules(id) ON DELETE NO ACTION;

CREATE TABLE incident_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  type TEXT NOT NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user','system','ai')),
  actor_id TEXT,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX idx_incident_events_incident ON incident_events (incident_id, at);

CREATE TABLE jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  queue TEXT NOT NULL,
  dedupe_key TEXT,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','dead','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 8,
  run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lease_token UUID,
  lease_expires_at TIMESTAMPTZ,
  last_error TEXT,
  trace_context JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  UNIQUE (queue, dedupe_key)
);
CREATE INDEX idx_jobs_ready ON jobs (queue, run_at) WHERE status = 'queued';
CREATE INDEX idx_jobs_lease ON jobs (lease_expires_at) WHERE status = 'running';
CREATE INDEX idx_jobs_finished ON jobs (finished_at) WHERE status IN ('done','dead','cancelled');

CREATE TABLE notification_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  event_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (incident_id, channel, event_key)
);

CREATE TABLE service_api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes TEXT[] NOT NULL CHECK (cardinality(scopes) > 0 AND scopes <@ ARRAY['errors:write','deploys:write']),
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_service_api_keys_service ON service_api_keys (service_id);
INSERT INTO service_api_keys (service_id, name, key_hash, scopes)
SELECT id, 'default', api_key_hash, ARRAY['errors:write'] FROM services WHERE api_key_hash IS NOT NULL;
