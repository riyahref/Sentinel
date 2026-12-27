CREATE TABLE issues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  culprit TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','ignored')),
  merged_into_id UUID REFERENCES issues(id) ON DELETE SET NULL,
  event_count BIGINT NOT NULL DEFAULT 0,
  first_seen_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL,
  resolved_at TIMESTAMPTZ,
  regressed_at TIMESTAMPTZ,
  CHECK (merged_into_id IS DISTINCT FROM id)
);
CREATE INDEX idx_issues_service_last_seen ON issues (service_id, last_seen_at DESC);
CREATE TABLE issue_fingerprints (
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  algo_version SMALLINT NOT NULL,
  fingerprint TEXT NOT NULL,
  issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (service_id, algo_version, fingerprint)
);
CREATE INDEX idx_issue_fingerprints_issue ON issue_fingerprints (issue_id);
ALTER TABLE error_events
  ADD COLUMN issue_id UUID REFERENCES issues(id) ON DELETE SET NULL,
  ADD COLUMN release TEXT,
  ADD COLUMN error_type TEXT;
CREATE INDEX idx_error_events_issue ON error_events (issue_id, occurred_at DESC);
