LOCK TABLE incidents IN SHARE ROW EXCLUSIVE MODE;
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY rule_id ORDER BY opened_at, id) AS rn
  FROM incidents WHERE resolved_at IS NULL
)
UPDATE incidents i SET resolved_at = now(), updated_at = now()
FROM ranked r WHERE r.id = i.id AND r.rn > 1;
CREATE UNIQUE INDEX uq_incidents_one_open_per_rule ON incidents (rule_id) WHERE resolved_at IS NULL;

UPDATE services SET check_interval_seconds = LEAST(GREATEST(check_interval_seconds, 1), 86400),
                    timeout_ms = LEAST(GREATEST(timeout_ms, 100), 60000), updated_at = now()
WHERE check_interval_seconds NOT BETWEEN 1 AND 86400 OR timeout_ms NOT BETWEEN 100 AND 60000;
ALTER TABLE services
  ADD CONSTRAINT services_interval_range CHECK (check_interval_seconds BETWEEN 1 AND 86400),
  ADD CONSTRAINT services_timeout_range  CHECK (timeout_ms BETWEEN 100 AND 60000);

ALTER TABLE users
  ADD COLUMN role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin','viewer')),
  ADD COLUMN disabled_at TIMESTAMPTZ;
ALTER TABLE users ALTER COLUMN role SET DEFAULT 'viewer';

CREATE TABLE sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id UUID NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  rotated_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_sessions_family ON sessions (family_id);
CREATE INDEX idx_sessions_user ON sessions (user_id);

CREATE TABLE audit_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user','system','ai')),
  actor_id TEXT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX idx_audit_target ON audit_log (target_type, target_id, at DESC);
