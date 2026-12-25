# Next-generation product vision

## Statement

> Sentinel tells a small team that something broke, shows how much it matters, and explains the likely cause with evidence they can check.

**For:** one team running roughly 5 to 100 services on its own infrastructure.
**Not for:** large organisations needing log search, on-call schedules or multi-tenant accounts.

## From alert to understanding

| Question | Today | Next generation |
|---|---|---|
| Is it really down? | One check decides; figures can be wrong (E5) | Thresholds, correct figures, and "unknown" when data is missing |
| Will I be told? | Only if Slack works first time (E11) | Retried, tracked and visible |
| Does it matter? | No context | SLO and error budget remaining |
| Is this new? | Flat list of errors | Grouped issues with first seen, regression and release |
| What changed? | Unknown | Deploys on the incident timeline |
| What is the likely cause? | Investigate by hand | Evidence-cited report, or a clear "not enough evidence" |
| What did we learn? | Nothing kept | Timeline, confirmed cause, reviewed postmortem |

## Capabilities

1. **Trustworthy monitoring** (phases 0-1). Correct numbers, safe scheduling, no silent loss.
2. **Impact, not noise** (phase 2). SLOs and burn-rate alerts.
3. **Issues, not events** (phase 3). Deterministic grouping of errors.
4. **Evidence-based investigation** (phase 4). The headline feature.
5. **Learning loop** (phase 5). Merge suggestions, postmortems, MCP access.

## Principles

- **Alerts never wait for AI.** The alert is committed and sent first. AI adds to it later.
- **Useful with AI off.** Phases 0 to 3 use no model.
- **Every claim can be checked.** A claim links to stored evidence, or it is removed.
- **"I don't know" is a valid answer** and is tested as one.
- **AI reads and proposes. People decide.**

## Success measures

Targets are proposals to confirm. "Today" values are measured only where shown.

| Measure | Today | Target | Phase |
|---|---|---|---|
| Checks lost over 100 worker kills | Lost (E7) | 0 | 1 |
| Services with duplicate open incidents | 6 of 40 (E10) | 0 | 1 |
| Notifications delivered after a 10-minute Slack outage | 0% (E11) | 100% | 1 |
| 30-day service metrics, p95 at 1.7M rows | 107 ms (one query) | under 50 ms | 2 |
| Events per issue in the fault lab | 1 | report measured value | 3 |
| Correct root-cause category | none | beats the heuristic baseline by 15 points or more | 4 |
| Unsupported claims | none | under 5% | 4 |
| Tokens per investigation | none | at most 15,000, on a free plan | 4 |

## Limits to state openly

Sentinel sees checks, errors reported by its SDK, deploys, runbooks and declared dependencies. It has no host metrics or logs. The investigator can only find causes visible in that data, and the evals must be built around that fact.
