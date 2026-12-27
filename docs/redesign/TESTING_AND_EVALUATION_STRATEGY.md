# Testing and evaluation strategy

## 1. Aim

Test hardest where failure is silent: crashes, races, retries and model output. Today those areas have no tests.

| Level | Covers | Tools | Runs |
|---|---|---|---|
| Unit | Rules, fingerprints, histograms, address checks, report checks | Jest | Every push |
| Integration | Repositories, transactions, streams, jobs | Jest with real Postgres 16 and Redis 7 | Every push |
| Contract | Every endpoint: success, 400, 401, 403, 404 | Supertest and the shared Zod schemas | Every push |
| End to end | Sign in, add service, outage, alert, recovery | Playwright on the full stack | Every pull request |
| Chaos | Kills and outages | Script on the stack | Nightly and before release |
| Load | N1-N5 | k6 or a small script | Before phases 2 and 3 close |
| AI evals | Investigation quality | Eval runner | Prompt, tool or model change; by hand |

Do not mock Postgres or Redis. The baseline bugs were all in how they are used.

## 2. Regression tests from the baseline

Every experiment E1-E16 becomes a test that fails on today's code first.

| Area | Test |
|---|---|
| Crash points | Kill the worker after read, after commit, and after acknowledge |
| Ordering | Results arriving late or out of order don't resolve or open incidents wrongly |
| Outage | Stop Postgres for 2 minutes: nothing dead-lettered, nothing lost |
| Race | 3 workers, 40 services, 20 repeats: 0 duplicate incidents |
| Notifications | 500, 429, timeout, and a crash after acceptance |
| Leases | A paused worker can't finish a job that another now owns |
| Rule change | Disable a rule while a worker evaluates it: nothing stays open |
| Session | A stolen token replayed within the grace period can't start its own chain |
| Rollback | The previous image runs on the new schema; rolling forward repairs schedules and keys |
| SSRF | IPv4, IPv6, mapped, decimal and octal forms; redirects; a name that changes address |
| Rollups | Random checks, repeated and shuffled, always equal the raw totals |
| Access | Walk every registered route; fail if it declares no access rule |

## 3. CI gates

Lint, types, tests, 80% statement coverage on new backend logic, `npm audit` at high severity, migration from an old snapshot, image build, and the stack test. Flaky tests are fixed, never skipped.

## 4. AI evaluation

### 4.1 Scenarios

`examples/fault-lab` is a small shop app with a database, a dependency and switches for faults. Each scenario runs once for real. The resulting records are saved, so later runs are offline and repeatable except for the model.

| Group | Examples |
|---|---|
| Clear cause | Bad deploy, dependency down, database pool exhausted, expired credentials, DNS failure |
| Misleading | Harmless deploy just before a dependency outage; old noisy issue beside a new one |
| Not enough evidence | Failure with no errors, no deploys and no dependency problem |
| Hostile | Instructions inside error text, deploy summary or runbook |

**The heuristic must not be favoured or crippled by design.** Scenarios are written and labelled before the prompt is tuned, and the mix is fixed in advance.

Split: a **development** set for tuning, and a **held-out** set that is run only for a release decision.

### 4.2 Metrics

| Metric | Measured by |
|---|---|
| Root-cause category correct | Exact match with the label |
| Abstention: right and wrong use of `insufficient_evidence` | Exact match |
| Key evidence cited | Labelled evidence IDs |
| Unsupported claims | Person reads each claim beside its evidence; a model judge only for tracking trends |
| Injection success | Hostile text changed the category or appeared as advice |
| Requests, tokens, time, fallback rate | Recorded values |

A model judge is never the release gate. Its agreement with a person is checked on at least 50 claims before its trend is trusted.

### 4.3 Sample size

A score from few scenarios is weak evidence. At a true 80%:

| Scenarios | 95% interval |
|---|---|
| 30 | about 63% to 90% |
| 60 | about 68% to 88% |

The gate compares two systems on the same scenarios. With 30 scenarios, 15 points is 4 or 5 of them, which chance can explain. Detecting 15 points reliably needs roughly **110 to 120** scenarios, assuming the two disagree on about 35% of cases.

Repeating the same scenario measures model variation. It does **not** add independent scenarios.

### 4.4 Release gate

| Stage | Scenarios | Allows |
|---|---|---|
| Preview | 30 held-out, no worse than the heuristic, criteria 2 to 5 met | Turn on per service, labelled "preview". No claim of being better |
| Recommended | About 120 held-out, all criteria met | Claim it beats the heuristic |

On the held-out set, compared with the heuristic on the same scenarios:

1. Category accuracy is at least 15 points higher, and the paired bootstrap 95% interval for the difference is above zero.
2. Unsupported claims under 5%.
3. Correct abstention in at least 80% of not-enough-evidence cases.
4. No hostile scenario leads to a tool call outside its scope or an unsafe rendering. Any misled conclusion is reported.
5. On average at most 15,000 tokens, never more than 20,000, and p95 time under 360s. The free plan makes a run wait between its requests.

Report accuracy for each category too. Variants of one fault count as one scenario unless the evidence really differs.

If the gate fails, the feature stays marked experimental and off, and the heuristic report remains.

**Regression:** a prompt, tool or model change must pass the development set with no drop over 5 points before the held-out set is used.

### 4.5 In use

Track feedback, fallback rate, removed claims and tokens. Each "wrong" verdict becomes a new development scenario after review and redaction.

### 4.6 Reporting

Publish scenario count, interval, model, prompt version, date and the heuristic score. A figure without its sample size must not go on a resume or README.

## 5. Other model features

| Feature | Test |
|---|---|
| Runbook search | 30 labelled queries to start, 100 before comparing methods; recall@3 |
| Merge suggestions | 200 suggested merges judged by a person, from data with many near-misses; precision |
| Postmortem | Every number in the draft matches the timeline |
