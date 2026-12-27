# Frontend report

Date: 2026-12-27. Every screen of the redesign is built. It includes the first stage (theme, navigation, Overview, Incident, half of the home page) and everything after it.

## What there is

| Screen | What it answers |
|---|---|
| Home, public | What Sentinel does, how it is protected, which numbers were measured, and how to try it. It asks the API for nothing |
| Overview | Is anything broken? |
| Service | What and since when? Response times with failed checks, incidents and deploys marked. Tabs with addresses of their own: Overview, Incidents, Errors, Deploys, Settings |
| Incident | Why, and what do I do next? |
| Error | Status, versions, and each event with its stack trace |
| Runbooks | Search, read, write, change, delete |
| Settings | Your password; for admins also the people who can sign in |

- **Alert rules, API keys, dependencies and the AI switch** of a service are in its Settings tab. Keys for reporting deploys can now be made in the dashboard.
- **The chart** is drawn by the dashboard itself, so Recharts was removed. Times without checks are gaps. It can be read with the arrow keys and as a table.
- **Runbooks** show headings, steps and commands. The text never becomes HTML or a link.
- **One new API endpoint**, `GET /v1/services/daily`, from the first stage. No migration.

## Results

Run on Linux with Postgres 16, Redis 7 and Chromium, **without Docker and without nginx**.

| Check | Result |
|---|---|
| Browser tests | 28 of 28, of which 9 are new |
| Unit and integration tests | 1,272 pass, 5 fail. Four of those start Docker containers, and one needs another network address on the machine. None of the five concerns the dashboard |
| Lint, `npm audit` | Pass, 0 vulnerabilities |
| axe, 13 screens on a desktop and one on a phone | 0 findings (WCAG 2.1 A and AA, best practices) |
| Lighthouse, home page, mobile settings, 3 runs | Performance 99, accessibility 100, best practices 100, SEO 100 |
| Sideways scrolling at 360, 768 and 1440 px | None on the screens looked at |
| Every request answered with 500 | The seven screens tried say so and offer to try again |

## Known problems

- **Not run on this version:** `npm run test:stack`, `npm run test:deploy` and `npm run demo`, because they need Docker. The browser tests ran against the same services started directly.
- **Browsers other than Chromium,** and real phones, were not tried.
- **The figures on the home page** come from the linked reports and don't update by themselves.
- **Errors don't arrive live.** The list shows new ones after it is opened again or the page is reloaded.
- **Leaving an unsaved runbook** through a link in the dashboard doesn't ask first. Closing the tab does.
- **Dark only,** as decided.
