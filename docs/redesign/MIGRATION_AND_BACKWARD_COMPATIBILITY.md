# Migration and backward compatibility

## 1. Promise

- **SDK users change nothing.** `POST /v1/errors`, its header, fields and response keep working in every phase.
- **Existing data is kept**, except raw checks and errors past the new retention periods. That deletion begins in phase 1 and must be announced, with an export command.
- **Existing keys keep working** until revoked.

It isn't known whether a real installation exists (Q2). The plan assumes one does.

## 2. What was tested

On a disposable database holding the current schema with deliberately bad data:

| Check | Result |
|---|---|
| All proposed table changes applied in order | Pass |
| Duplicate incidents and out-of-range intervals repaired | Pass |
| Current API's 27 tests on the final schema | Pass |
| Service deletion still removes its records | Pass |
| Current worker, collector and notifier on the new schema | **Not tested** |

## 3. Visible changes

| Change | Who notices | Phase | Handling |
|---|---|---|---|
| Uptime figures drop to their true value | Operators | 0 | Release note with the reason |
| `status: "UNKNOWN"` and `null` uptime | API clients | 0 | Dashboard updated in the same release |
| Everyone signs in once | Operators | 0 | Release note |
| Default admin password refused in production | Operators | 0 | Reset script, run before upgrading |
| Invalid IDs, intervals and rule configs return 400 | API clients | 0 | Existing bad rules are listed by a check script and disabled, not deleted |
| Alert-rule errors use the common shape | API clients | 0 | Release note |
| Socket connections need a token | Dashboard | 0 | Same release |
| CORS needs listed origins | Other browser clients | 0 | Setting |
| Private targets need a CIDR list | Self-hosters | 0 | Allowed for one release with a warning |
| Deleting a rule keeps its incidents | Operators | 1 | Improvement |
| Notification stream retired | Custom consumers, if any | 1 | Section 5 |

## 4. Order for each phase

1. Back up, and check that the backup can be read.
2. Apply the migration, which only adds.
3. Start new consumers, then new producers.
4. Watch for 24 hours.
5. Remove old columns in a **later** release, after nothing reads them.

**Migration runner.** It ships in its own release first. Only after that can the application use a database role without table-change rights, because the current API alters tables at each start.

## 5. Switching notifications (phase 1)

1. Release a notifier that reads **both** `jobs` and `notifications:raw`.
2. Stop **all** old workers, then start new ones. Old and new workers must not run together, because an old worker ignores the new lock, thresholds and jobs. Checks wait in the stream for those few seconds.
3. Confirm with a test message that jobs are delivered.
4. When `notifications:raw` has no new or pending messages, remove the old reader in the next release.

**Repeat risk:** a message already sent but not acknowledged may be sent again. It carries the incident ID.

## 6. Switching the scheduler (phase 1)

Stop the old collector before starting the new one. The gap is a few seconds. First checks are spread over up to a minute.

A repair query runs every minute and adds missing `check_schedules` and `service_api_keys` rows. This covers services created by an older API during a rollback. It never re-adds a key that was revoked.

## 7. Rollups (phase 2)

The new worker fills the last 35 days by itself, oldest first. It replaces whole buckets, so it is safe to repeat. The API reads raw checks for every day that isn't verified yet. The command `backfillRollups.js` does the same for all days at once and also corrects days that were already verified.

## 8. Rolling back

| From | To | Safe? | Note |
|---|---|---|---|
| Phase 0 | Current version | **Only before roles are used** | The old version ignores roles and disabled users, and uses the old secrets setting. Everyone signs in again |
| Phase 1 | Phase 0 | Yes, with care | Waiting jobs stay in Postgres and are sent after rolling forward. Revoking a key also clears the old key column, so it stays revoked. Archived rules are always disabled, so the old worker skips them. Deleting a rule that has incidents fails with 500 |
| Phase 3 | Phase 1 | Yes | Errors stored meanwhile have no issue; run the backfill. Phase 3 is built before phase 2 |
| Phase 2 | Phase 4 | Yes | Phase 2 is built after phase 4. The older worker writes no rollups; after rolling forward the gap is filled by itself, and the backfill checks the rest. Migration 009 is applied after 011, which the runner allows |
| Phase 4 or 5 | Earlier | Yes | AI records are ignored |

**Rule:** once viewers exist, never roll back past phase 0 on a reachable server. Fix forward or restore.

## 9. Columns to remove later

| Column | Replaced by | Earliest removal |
|---|---|---|
| `users.refresh_token_hash` | `sessions` | Phase 1 |
| `services.api_key_hash` | `service_api_keys` | Phase 2 |

## 10. Postgres version

CI moves from 15 to 16 to match Compose. No image change is needed. If one is ever made from Alpine to Debian, use a dump and restore into a **new** volume. Reusing the old volume can corrupt text indexes.
