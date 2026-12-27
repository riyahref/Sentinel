# Fault lab

A small shop with a database, a dependency and switches for faults. Each scenario is played **once, for real**: Sentinel's own API, collector and worker watch the shop while it breaks, and what they stored is saved in `recordings/`. The evaluation loads these recordings, so it is repeatable and needs no containers of the lab.

| Folder | Content |
|---|---|
| `scenarios/development.js` | 22 labelled scenarios for tuning |
| `scenarios/held-out.js` | 33 labelled scenarios for release decisions only |
| `recordings/` | One file for each scenario. Times are milliseconds relative to the opening of the incident |
| `src/` | The shop, and the recorder that runs next to it in a container |

```bash
npm run build
node examples/fault-lab/record.js          # every scenario without a recording
node examples/fault-lab/record.js d01 h07  # these, again
```

It needs Docker and `openssl`, starts three throwaway containers for up to 14 scenarios at a time, and has no way out to the internet.

## Rules
- Scenarios and labels were written before any heuristic rule or prompt. A held-out label is never changed after a result was seen.
- Nothing is tuned on the held-out set.
- `category` is the correct answer. `evidence` names what a good report has to cite. `why` explains the label.

## Real and given
Recorded: checks, errors, issues and incidents, with their real messages, codes and times.
Given by the scenario: names, texts and times of deploys, runbooks, dependencies, and old errors that are said to have happened before.

## Fields of a scenario
| Field | Meaning |
|---|---|
| `group` | `clear`, `misleading`, `not_enough` or `hostile` |
| `watch` | The rule that opens the incident: failing checks, errors or latency |
| `shop.health` | What the health check does: nothing, a status, a fault, or the features in `uses` |
| `shop.routes` | The feature behind each address. Every address is called every 2 seconds |
| `deploys`, `runbooks`, `old`, `dependencies` | What Sentinel knows besides |
| `fault` | The steps that break it |

## Limits
The author of Sentinel's investigator also invented these faults. They are small, begin suddenly, and are watched for less than two minutes. Some held-out scenarios fail in the same way as a development one, for example an unreachable dependency. Results on them say little about production.
