# Risk register

L = likelihood, I = impact: low, medium or high. Ordered by priority.

| ID | Risk | L | I | Reduce by | Sign it is happening | Phase |
|---|---|---|---|---|---|---|
| R1 | Scope is too large and nothing is finished | H | H | Release each phase alone; finish 0 and 1 first; phase 5 is optional | Phase open with several L tasks at once | All |
| R2 | A current installation is exposed through public secrets, or a push deploys one | M | H | Phase 0 first; replace secrets and check ports now | Unknown sign-ins | 0 |
| R3 | The investigator doesn't beat the heuristic, or there are too few scenarios to know | M | M | Score the heuristic first; ship 4a alone; "preview" label until about 120 scenarios | Difference interval includes zero | 4 |
| R4 | Confident but wrong AI reports mislead operators | M | H | Evidence beside claims, abstention, confidence cap, "advisory" label | "Wrong" feedback | 4 |
| R5 | Evals look better than reality because the author wrote the faults | H | M | Held-out set, misleading cases, state limits openly | Real feedback below eval score | 4 |
| R6 | Alerts lost or repeated when switching notification paths | M | H | One release that reads both paths; fixed order; test message | Missing deliveries | 1 |
| R7 | Migration damages or locks data | L | H | Backup, copy test, `lock_timeout` | Migration timeout | All |
| R8 | Rolling back re-enables revoked keys or ignores roles | M | H | Clear the old key hash on revoke; minimum rollback version | Old image started | 0, 1 |
| R9 | Prompt injection changes a report | M | M | Read-only scoped tools, plain text, hostile evals | Injection cases fail | 4 |
| R10 | Personal data reaches the model provider | M | H | Off by default, redaction tests, published list | Pattern found in stored prompts | 4 |
| R11 | AI uses up the free quota | M | L | Reservation before each request, limits per run, minute and day, cooldown; then the heuristic report | Self-alert at 80% of the day | 4 |
| R12 | Blocking private targets breaks self-hosters | M | M | Setting stays allowed on upgrades, with a warning | Checks refused after upgrade | 0 |
| R13 | Slow targets fill collector capacity | M | M | Timeouts, per-host limit, delay metric | Schedule delay grows | 1 |
| R14 | An error flood fills the disk or slows ingest | M | M | Key limits, size limits, retention | Table growth | 1, 3 |
| R15 | Fingerprints hide a new bug inside an old issue | M | M | Precision bar, versioned algorithm, regression flag | Varied events in one issue | 3 |
| R16 | The single server fails | M | H | Off-host backup, restore practice, external heartbeat. Accepted: no high availability | Heartbeat alert | 0 |
| R17 | Model or API behaviour changes | M | M | Pinned model in config, small provider interface, evals | Schema failures rise | 4 |
| R18 | AGPL code copied by accident | L | H | Design ideas only from Checkmate; no code copied | Review | 1 |
| R19 | Dependency upgrades break the dashboard | M | M | Browser test first, one upgrade per change | Failed build | 0 |
| R20 | Resume figures that can't be defended | M | H | Only measured results, with sample size and method | Number without a report | All |
| R21 | Changing names in messages make issues without limit, because issues are never deleted | M | M | None yet. Known problem of phase 3; retention for issues to be designed | Growth of `issues` | 3 |

**Accepted:** single tenant, single host, at-least-once notifications, up to 24 hours of data loss after a disaster, and about 1 second of stream data on a Redis crash.
