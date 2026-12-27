ALTER TABLE services ADD COLUMN ai_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE incidents
  ADD COLUMN confirmed_category TEXT,
  ADD COLUMN confirmed_cause TEXT,
  ADD COLUMN confirmed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN confirmed_at TIMESTAMPTZ;

CREATE TABLE deploys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  commit_sha TEXT,
  summary TEXT,
  deployed_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (service_id, version, deployed_at)
);
CREATE INDEX idx_deploys_service_time ON deploys (service_id, deployed_at DESC);
CREATE TABLE service_dependencies (
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  depends_on_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  PRIMARY KEY (service_id, depends_on_id),
  CHECK (service_id <> depends_on_id)
);
CREATE INDEX idx_service_dependencies_reverse ON service_dependencies (depends_on_id);
CREATE TABLE runbooks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  body_md TEXT NOT NULL CHECK (length(body_md) <= 50000),
  rule_types TEXT[] NOT NULL DEFAULT '{}',
  version INTEGER NOT NULL DEFAULT 1,
  search TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('english', title), 'A') || setweight(to_tsvector('english', body_md), 'B')) STORED,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_runbooks_search ON runbooks USING gin (search);
CREATE TABLE runbook_services (
  runbook_id UUID NOT NULL REFERENCES runbooks(id) ON DELETE CASCADE,
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  PRIMARY KEY (runbook_id, service_id)
);
CREATE TABLE investigations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  trigger TEXT NOT NULL CHECK (trigger IN ('auto','manual')),
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','fallback','failed','skipped')),
  status_reason TEXT,
  job_id UUID,
  attempt INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ,
  heuristic_report JSONB,
  model TEXT,
  prompt_version TEXT,
  report JSONB,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  cached_input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  requests INTEGER NOT NULL DEFAULT 0,
  feedback TEXT CHECK (feedback IN ('correct','partly','wrong')),
  feedback_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX uq_investigations_active ON investigations (incident_id) WHERE status IN ('queued','running');
CREATE INDEX idx_investigations_incident ON investigations (incident_id, created_at DESC);
CREATE TABLE investigation_steps (
  investigation_id UUID NOT NULL REFERENCES investigations(id) ON DELETE CASCADE,
  attempt INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  tool TEXT NOT NULL,
  input JSONB NOT NULL,
  output JSONB,
  evidence_ids TEXT[] NOT NULL DEFAULT '{}',
  is_error BOOLEAN NOT NULL DEFAULT false,
  duration_ms INTEGER NOT NULL,
  PRIMARY KEY (investigation_id, attempt, seq)
);
CREATE TABLE ai_spend (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  day DATE NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('investigation','postmortem')),
  ref_id UUID NOT NULL,
  attempt INTEGER NOT NULL,
  reserved_requests INTEGER NOT NULL,
  reserved_tokens INTEGER NOT NULL,
  spent_requests INTEGER NOT NULL DEFAULT 0,
  spent_tokens INTEGER NOT NULL DEFAULT 0,
  -- The limits per minute need a time, and a Retry-After must hold for every worker and after a restart.
  reserved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  blocked_until TIMESTAMPTZ,
  settled_at TIMESTAMPTZ,
  UNIQUE (purpose, ref_id, attempt)
);
CREATE INDEX idx_ai_spend_day ON ai_spend (day);

-- The AI worker's role sees and changes only its own two queues. This never applies to the tables' owner, which
-- every other process uses. The policies name no role, so a backup restores on a server without that role.
ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY investigation_jobs ON jobs USING (queue IN ('investigations','model-runs')) WITH CHECK (queue IN ('investigations','model-runs'));
CREATE POLICY investigation_notifications ON jobs FOR INSERT
  WITH CHECK (queue = 'notifications' AND payload->>'event' = 'investigated');
-- ON CONFLICT also needs to see the row that it would collide with.
CREATE POLICY investigation_notifications_seen ON jobs FOR SELECT
  USING (queue = 'notifications' AND payload->>'event' = 'investigated');
