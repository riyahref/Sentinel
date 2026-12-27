-- Phase 2 was built after phases 3 and 4, so existing databases get this file after 010 and 011.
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
