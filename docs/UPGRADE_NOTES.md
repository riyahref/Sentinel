# Upgrade notes: Phase 0, "Correct and safe"

Read this before upgrading an existing installation. The order matters.

## What you will notice

- **Uptime figures drop to their true value.** They used to look at the newest 500 to 2,000 checks only, so older failures disappeared. A service with 500 good checks after a day of failures showed 100% and now shows 17.37%.
- **Services can be `UNKNOWN`,** with `null` uptime, when no check has arrived for 3 intervals or none ever has. They used to show `UP` and 100%. API clients must accept both.
- **`coverage` is new.** It says how much of each window the checks account for, from 0 to 1.
