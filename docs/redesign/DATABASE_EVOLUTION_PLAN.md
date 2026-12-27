# Database evolution plan

**Checked by running.** The SQL for phases 0 to 5 below was applied in order to a disposable Postgres 16.16 database holding the current schema, duplicate open incidents and an out-of-range interval. All steps succeeded and the bad data was repaired. The current API code then passed its 27 tests on the final schema. Nothing was applied to a real database.

## 1. Entities

| Entity | Change | Phase |
|---|---|---|
| `services` | Range checks; `ai_enabled`; `is_public`; `api_key_hash` retired later | 0, 4, 5 |
| `checks` | `error_code` for DNS, connection and TLS failures. The unique key on service and time is what makes ingestion repeatable | 1 |
| `users` | `role`, `disabled_at`; `refresh_token_hash` retired later | 0 |
| `alert_rules` | `recovery_count`, `archived_at`, one new type; archived rules are always disabled | 1, 2 |
| `incidents` | One open per rule; acknowledgement, resolution reason, rule snapshot, recovery progress; confirmed cause | 0, 1, 4 |
| `error_events` | `issue_id`, `release`, `error_type` | 3 |
| **New** | `sessions`, `audit_log` | 0 |
| **New** | `check_schedules`, `incident_events`, `jobs`, `notification_deliveries`, `service_api_keys` | 1 |
| **New** | `check_rollups_5m`, `check_rollups_1d`, `slos` | 2 |
| **New** | `issues`, `issue_fingerprints` | 3 |
| **New** | `deploys`, `service_dependencies`, `runbooks`, `runbook_services`, `investigations`, `investigation_steps`, `ai_spend` | 4 |
| **New** | `suggestions`, `postmortems`, `issue_embeddings` | 5 |

## 2. Entity relationships

```mermaid
erDiagram
  users ||--o{ sessions : has
  services ||--o{ checks : records
  services ||--|| check_schedules : "due at"
  services ||--o{ check_rollups_5m : summarises
  services ||--o{ check_rollups_1d : summarises
  services ||--o| slos : targets
  services ||--o{ service_api_keys : owns
  services ||--o{ alert_rules : has
  services ||--o{ incidents : has
  alert_rules ||--o{ incidents : opens
  incidents ||--o{ incident_events : timeline
  incidents ||--o{ notification_deliveries : notifies
  incidents ||--o{ investigations : explained_by
  incidents ||--o| postmortems : reviewed_in
  investigations ||--o{ investigation_steps : runs
  services ||--o{ issues : has
  issues ||--o{ issue_fingerprints : groups
  issues ||--o{ error_events : contains
  services ||--o{ deploys : receives
  services ||--o{ service_dependencies : depends
  runbooks ||--o{ runbook_services : linked
  services ||--o{ runbook_services : linked
  services ||--o{ suggestions : receives
```

`jobs`, `audit_log` and `ai_spend` stand alone. They refer to other records by ID in their data and have no foreign keys, so history outlives what it describes.

## 3. Migrations by phase

First, replace the runner. Today every file runs again on every start, which rebuilds an index on `checks` each time (1.0s at 1.7M rows). The new runner keeps a `schema_migrations` table with checksums, takes an advisory lock, and runs each new file once in a transaction. On an existing database it records files 001 to 006 as applied, after checking that their tables exist. A file can be marked to run outside a transaction, which `CREATE INDEX CONCURRENTLY` needs. The runner polls `pg_try_advisory_lock` rather than waiting on the lock, because a waiting session can deadlock with a concurrent index build.

### Phase 0: Correctness and sessions

Closes existing duplicate incidents before adding the index that prevents them. Out-of-range intervals are clamped, because values above about 24.8 days currently cause a request flood (E15). Existing users become admins; new ones default to viewer.

```sql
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
```

### Phase 1: Scheduling, incidents and jobs

The file starts with a lock on `services`, so a service deleted at the same moment waits instead of causing a deadlock.

The rule foreign key changes from `CASCADE` to `NO ACTION`, so a rule with history can't be deleted by mistake. Deleting a service still removes everything under it, which was tested. Existing API keys are copied to the new table with `errors:write`.

```sql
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
```

### Phase 2: Rollups and SLOs

A backfill compares each bucket with the raw checks and **replaces** it when it differs, holding the service lock from ingestion. Replacing instead of adding means repeats and overlap can't double-count. `covered_seconds` adds the service interval in force at each check, so coverage stays right when the interval changes. A bucket that is already right keeps that value; backfilled ones use the current interval, which is an estimate.

**A daily row is also the proof that a day was verified.** The maintenance loop writes it after midnight UTC, once the 5-minute rows of the day equal the raw checks. Readers use the rollups of a day only when its daily row exists. Everything else, always including today, comes from raw checks. So no state says whether the backfill has finished, and figures are right before, during and after it.

This is migration 009, applied after 010 and 011. It holds only the two rollup tables. `slos` and the new rule type below aren't built; they get a later number.

```sql
CREATE TABLE check_rollups_5m (
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  bucket TIMESTAMPTZ NOT NULL,
  total INTEGER NOT NULL,
  ok INTEGER NOT NULL,
  covered_seconds INTEGER NOT NULL,
  latency_hist INTEGER[] NOT NULL,
  latency_max_ms INTEGER NOT NULL,
  PRIMARY KEY (service_id, bucket)
);
CREATE TABLE check_rollups_1d (LIKE check_rollups_5m INCLUDING ALL);
ALTER TABLE check_rollups_1d ADD FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE;

CREATE TABLE slos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL UNIQUE REFERENCES services(id) ON DELETE CASCADE,
  objective NUMERIC(6,5) NOT NULL CHECK (objective >= 0.9 AND objective < 1),
  window_days INTEGER NOT NULL DEFAULT 30 CHECK (window_days IN (7, 28, 30)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE alert_rules DROP CONSTRAINT alert_rules_type_check;
ALTER TABLE alert_rules ADD CONSTRAINT alert_rules_type_check
  CHECK (type IN ('consecutive_failures','latency_p95_threshold','error_rate_threshold','slo_burn_rate'));
```

### Phase 3: Issues

Events recorded before this phase keep `issue_id` empty. `backfillIssues` fills in the last 30 days. This is migration 010. It is applied before 009, which belongs to the postponed phase 2.

```sql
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
```

### Phase 4: Deploys, runbooks and investigations

`investigations` allows one active run per incident through a partial unique index. `ai_spend` holds one row for each request to the model, in requests and tokens. Phase 4 replaced the dollar columns of the first version of this SQL (ADR-016).

```sql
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

-- The AI worker's role sees and changes only its own queue. This never applies to the tables' owner, which
-- every other process uses. The policies name no role, so a backup restores on a server without that role.
ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY investigation_jobs ON jobs USING (queue = 'investigations') WITH CHECK (queue = 'investigations');
CREATE POLICY investigation_notifications ON jobs FOR INSERT
  WITH CHECK (queue = 'notifications' AND payload->>'event' = 'investigated');
```

### Phase 5: Suggestions and postmortems

No database extension is needed. Section 4 explains why pgvector is left out.

```sql
ALTER TABLE services ADD COLUMN is_public BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE suggestions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind = 'merge_issues'),
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source = 'embedding'),
  payload JSONB NOT NULL,
  score REAL,
  dedupe_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','expired','reverted')),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  undo JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE postmortems (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL UNIQUE REFERENCES incidents(id) ON DELETE CASCADE,
  draft_md TEXT NOT NULL,
  final_md TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  prompt_version TEXT,
  published_by UUID REFERENCES users(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE issue_embeddings (
  issue_id UUID NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  embedding REAL[] NOT NULL,
  PRIMARY KEY (issue_id, model)
);
```

## 4. Why no pgvector

Merge suggestions compare one new issue with other issues of the **same service**, which is hundreds to a few thousand vectors of 384 numbers. The `ai-worker` can load and compare these in memory. pgvector would mean moving from the Alpine to the Debian Postgres image, which changes text sorting and can corrupt existing text indexes if the volume is reused.

Move to pgvector when one service passes about 20,000 issues, when a search takes over 50 ms, or when runbook evals justify vector search. Use a dump and restore into a new volume at that point.

## 5. Index purposes

| Index | Serves |
|---|---|
| `uq_incidents_one_open_per_rule` | Prevents duplicates (E10) and finds the open incident |
| `idx_check_schedules_due` | Claiming due checks |
| `idx_jobs_ready`, `idx_jobs_lease` | Claiming jobs and recovering expired leases; partial, so finished jobs don't slow them |
| `idx_issues_service_last_seen` | Issue list |
| `idx_error_events_issue` | Events for an issue |
| `idx_runbooks_search` | Full-text search |

The existing `idx_checks_service_id_checked_at` duplicates the index behind the unique constraint. It is still there, because migration 009 holds only the rollup tables. Drop it later with `DROP INDEX CONCURRENTLY`, after confirming plans don't change.

## 6. Transaction boundaries

| Operation | Must commit together |
|---|---|
| Ingest check | Check, rollup, incident change, timeline event, jobs |
| Ingest error | Issue, fingerprint, event, counts |
| Create, change, disable or delete a rule | Service lock first, then rule, incident, audit. This is the same lock ingestion takes, so a rule can't be disabled halfway through an evaluation |
| Edit service | Service and its schedule |
| Refresh session | Old token marked rotated, new session row |
| Create service | Service, schedule, first key, audit |
| Finish investigation | Report, status, spend, timeline event |
| Investigation job dies | Job, investigation marked failed, spend settled |

Lock order is always service, rule, incident.

No transaction stays open during an HTTP call to a target, Slack or a model.

## 7. Retention

Periods are defined once, in [BACKEND_ENGINEERING_DESIGN.md](BACKEND_ENGINEERING_DESIGN.md) section 12. At 280 bytes a check, 100 services at 30s intervals for 14 days is about 4.0M rows and 1.1 GB. The 35 days kept in phase 1 make that about 10.1M rows and 2.8 GB.

## 8. Safety rules

- Add first, switch code second, remove later. Columns are dropped at least one release after the last code that uses them.
- Set `lock_timeout = '5s'`, so a blocked migration fails instead of stopping traffic.
- Back up before each phase. Migrations are forward-only; recovery is a new migration or a restore.
- Large tables get indexes with `CONCURRENTLY`, outside a transaction. `error_events` in phase 3 may need this if it is large.
