# Security and reliability design

## 1. Threat model

**Assets:** operator accounts, service keys, error data (which may contain personal data), channel secrets, the model API key, and the network position of the collector.

| # | Threat | Today | Control | Phase |
|---|---|---|---|---|
| T1 | Forged login token | Public secret works (E1) | No defaults; startup fails in production if a secret is missing, short, known, or still a `CHANGE_THIS` placeholder | 0 |
| T2 | Stolen refresh token | Can't be revoked (E2) | SHA-256 session table, rotation, family revocation, logout, 30-day limit. The 30s grace period returns an access token only, so a thief can't start a second chain | 0 |
| T3 | Default admin password | Known default in the code. An existing install keeps it, and there is no way to change a password | Random first password; **refuse production start while a stored hash still matches the default**; password endpoint and reset script; first user is created as admin explicitly | 0 |
| T4 | Password guessing | Unlimited | Limits per account and address together, so strangers can't lock an operator out; same reply and similar timing for unknown accounts | 0 |
| T5 | SSRF through a service URL | Open (E4) | Section 3 | 0 |
| T6 | Sentinel used to flood a site | Interval overflow (E15) | Range limits, concurrency cap, per-host limit of 5 | 0 |
| T7 | Live data read without login | Open (E8) | Token on connect; disconnect when it expires | 0 |
| T8 | Database or Redis reachable from the internet | Ports published (E16) | No published ports in production; passwords; private network | 0 |
| T9 | Leaked service key | Can't be replaced | Scoped, revocable keys, rate limits | 1 |
| T10 | Fake deploy or error events | Not applicable yet | Separate scope for CI; events shown as claims, not facts | 4 |
| T11 | Prompt injection | Not applicable yet | [GENAI_SYSTEM_DESIGN.md](GENAI_SYSTEM_DESIGN.md) section 8 | 4 |
| T12 | Personal data sent to a model | Not applicable yet | Off by default, redaction, published list of what is sent | 4 |
| T13 | Using up the free AI quota | Not applicable yet | Limits per minute, day and run counted in Postgres; one automatic run per service in 30 minutes; admins only for manual runs | 4 |
| T14 | Script injection through error text | React escapes by default | Keep; no raw HTML; content security policy | 0 |
| T15 | Vulnerable dependencies | 13 flagged packages | Upgrade in a tested change; audit in CI; weekly update pull requests | 0 |
| T17 | Every container receives every secret, and `.env.production` can be committed | Confirmed: one shared env file; not in `.gitignore` | Each service gets only its own variables; ignore real env files in Git and Docker | 0 |
| T18 | Demo visitors read private data | Viewers would see URLs and stack traces | Separate host with synthetic data and no real secrets | 0 |
| T16 | CORS allows any origin with credentials | Open | Explicit origin list for REST and sockets | 0 |

## 2. Access

| Action | viewer | admin | service key | ai-worker |
|---|---|---|---|---|
| Read services, incidents, issues | ✓ | ✓ | ✗ | incident's service and direct dependencies |
| Change configuration | ✗ | ✓ | ✗ | ✗ |
| Write errors or deploys | ✗ | ✗ | by scope, own service | ✗ |
| Manage users and keys | ✗ | ✓ | ✗ | ✗ |
| Write investigation results | ✗ | ✗ | ✗ | ✓ |

- Authorisation lives in one middleware per route, and a test walks every route to check that it declares a rule.
- Role and disabled state are read from the database for admin writes. A role change therefore applies at once, not after 15 minutes.
- The dashboard keeps the access token in memory. The refresh token moves to an `HttpOnly`, `Secure`, `SameSite=Strict` cookie scoped to `/v1/auth`, so a page reload no longer signs the user out. `Origin` is checked on refresh and logout. The cookie needs HTTPS, so TLS must work first. Tabs share one refresh through the Web Locks API.
- Phase 0 adds two database roles, `sentinel_app` and `sentinel_migrate`, one release **after** the new migration runner, because the old API alters tables at startup. Phase 4 adds `sentinel_ai_read` (selected tables only) and `sentinel_ai_write` (its own tables and job queue, limited by row-level security).

**Data isolation.** Sentinel is single-tenant: every user can see every service. This must be documented. It isn't suitable for separating customers.

## 3. Guarded HTTP client

Used by the collector and by any outgoing webhook.

1. Only `http` and `https`, no credentials in the URL, at most 2,048 characters.
2. An `undici` agent with a custom `lookup` and `redirect: "manual"` resolves the name, rejects it if **any** returned address is blocked, and connects **to the address it checked**. There is no second lookup, which closes the rebinding gap seen elsewhere.
3. IP literals skip DNS lookup, so they are checked separately.
4. The same check runs for each redirect, up to 3.
5. Always blocked: link-local, multicast and reserved ranges; cloud metadata, including `fd00:ec2::254` and `100.100.100.200`; mapped, NAT64 and 6to4 forms of any blocked address; and Sentinel's own Postgres and Redis.
6. Loopback and private ranges are allowed only when listed in `MONITOR_ALLOWED_PRIVATE_CIDRS`. Self-hosters often monitor internal services, so if the variable is **unset** on an upgraded install, private ranges stay allowed for one release with a startup warning. The demo and production template set it to empty.

## 4. Failure behaviour

| Failure | Effect | Behaviour | Recovery |
|---|---|---|---|
| Worker crash | Messages pending | Another consumer claims them after 60s | Automatic |
| Postgres down | No checks, ingest or alerts | Collectors can't claim work, so checking stops. Messages already queued wait safely; API returns 503; the external heartbeat alerts | Automatic; shown as a coverage gap |
| Redis down | No checks flow | Collector keeps the latest 1,000 results in memory and counts what it drops; error ingest continues; notifications continue | Automatic; gaps shown as missing coverage |
| Redis data lost | Unprocessed checks lost | Append-only file with `everysec`: about 1s of loss on a crash | Consumer groups are recreated on `NOGROUP` |
| Slack down | Alerts late | Retries for 31 to 63 minutes, then `dead` and shown on the incident | Manual retry through the CLI. An outage longer than this needs one |
| Collector down | Nothing is checked | Services turn `UNKNOWN` after 3 missed intervals; Sentinel alerts on itself | Restart |
| Model provider down | No AI report | Heuristic report | Automatic for new incidents |
| Whole host down | No alerts at all | External heartbeat monitor notices | Restore |

**Retry storms:** jitter over half of each wait, caps, `Retry-After`, and a pause while a dependency is down.
**Backpressure:** collectors claim only what they have room for, and streams are trimmed. Trimming unread messages loses data, so an alert fires at 50% of the limit.
**Alert storms:** at most 20 notifications a minute per channel; the rest are combined into one summary.

## 5. Watching Sentinel

| Signal | Alert when |
|---|---|
| Schedule delay | p95 over 15s for 5 minutes |
| Oldest pending stream message | over 2 minutes |
| Stream length | over 50% of the limit |
| Dead-letter or dead jobs | any new one |
| Notification delay | p95 over 60s |
| API 5xx rate | over 1% for 5 minutes |
| AI quota | over 80% of the requests or tokens for 24 hours |
| Backup age | over 26 hours |

These alerts must not travel only through Sentinel. An external heartbeat service, if one is configured (an optional URL, off by default), receives a ping from the worker each minute, but only if the database answers, the newest check is recent, and no due notification is older than 5 minutes. A dead collector or notifier therefore stops the pings. A weekly test message proves the real channel still works.

The worker's maintenance loop evaluates the table above. Prometheus isn't required.

**Service goals for Sentinel:** 99.5% API availability over 30 days, and 95% of alerts sent within 30 seconds of the deciding check, excluding channel outages.

## 6. Backup and restore

- Nightly `pg_dump` in custom format, encrypted, stored off the host, kept 7 daily and 4 weekly. The host can add backups but not delete them, and the decryption key is kept elsewhere.
- `pg_dump` leaves out database roles, so a setup script creates them before a restore.
- After a restore, end all sessions, cancel waiting notifications, and review keys and users revoked since the backup.
- Targets: at most 24 hours of data lost, and service restored within 2 hours.
- A monthly scripted restore into an empty database checks row counts and starts the API. A backup counts only after it has been restored.
- Redis is not backed up. Its contents can be rebuilt or are short-lived.
- Secrets are stored separately from backups.

## 7. Release and rollback

Images are tagged by commit. Rollback starts the previous tag. The previous API passed its tests on the new schema, but **rolling back can undo security changes** such as roles. The rules and minimum versions are in [MIGRATION_AND_BACKWARD_COMPATIBILITY.md](MIGRATION_AND_BACKWARD_COMPATIBILITY.md).
