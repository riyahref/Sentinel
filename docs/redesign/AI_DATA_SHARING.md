# What Sentinel sends to Groq

Nothing, unless an operator sets `AI_ENABLED=true` and `GROQ_API_KEY` **and** switches on "AI investigations" for a service. Then one investigation sends up to 4 requests to `https://api.groq.com/openai/v1/chat/completions`, from the container `ai-worker` only.

## What is sent

| Part | Content | Limit |
|---|---|---|
| Instructions | Fixed text from `packages/ai-worker/src/prompts/investigate/v1.ts` | |
| Incident | Rule type and its numbers, times of opening and end | |
| Names | Of the service and of the services it directly depends on | 80 characters each |
| Checks | Number of checks and failures in steps of 5 minutes, latency, error codes such as `ENOTFOUND` or `HTTP 503`; up to 20 single results | 48 hours |
| Errors your application reported | Title, place in the code, message, first lines of the stack trace, route, release, counts and times | 600 characters of the message, 1,200 of the stack |
| Deploys | Version, time, the summary its author wrote | 200 characters of the summary, 30 days |
| Incidents | Of this service and its direct dependencies: rule type and times | 48 hours |
| Confirmed causes | Category and text a person entered for earlier incidents of the same rule | 300 characters |
| Runbooks | The sections that match, with title and version | 700 characters each |

The evidence of a run starts with at most about 2,000 tokens. Results of tools add at most about 800 for each of two rounds.

## What is never sent

- URLs of services, user accounts, emails of users, sessions, service keys, Slack or database settings. The database role that reads evidence can't read them.
- Anything of a service that isn't the one with the incident or a direct dependency.
- Real IDs. The model sees `SVC1` and `E7`.

## Redaction

Two passes, when evidence is read and once more on each finished request, replace: private keys, user and password in any URL, `Bearer`, `Basic` and `Digest` values, JWTs, keys with known prefixes (`sk_`, `gsk_`, `ghp_`, `AKIA` and others), Slack webhooks, values after words such as `password`, `token`, `secret`, `api_key`, `cookie` and `authorization`, email addresses, IPv4 and IPv6 addresses, UUIDs, numbers of 9 digits and more, and random text of 32 characters and more.

**Patterns miss some cases.** They don't recognise names of people, postal addresses, short passwords without a label, customer numbers below 9 digits, or business data inside an error message. If your errors, deploy summaries or runbooks can hold such data, clean them at the source or leave AI off for that service.

## What Groq does with it

As documented by Groq when this was written (December 2026, https://console.groq.com/docs/your-data): inputs and outputs of inference are not kept by default. In limited cases, for reliability or against abuse, they can be kept for up to 30 days. "Zero Data Retention" can be switched on in the settings of the Groq account. What is kept is stored in the United States. Check the current text yourself before you switch AI on; Sentinel can't enforce any of it.

## What is stored in Sentinel

Reports, the evidence they cite, and the results of tools, all redacted, in Postgres. They are deleted with the incident's service. The steps are visible to admins only. The key is in the environment of `ai-worker` only, and never in the database or a log.
