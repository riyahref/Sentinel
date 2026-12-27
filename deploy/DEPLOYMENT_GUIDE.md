# Deployment guide

One Linux server runs everything with Docker Compose. nginx ends HTTPS and serves the dashboard and API under one name. Only ports 80 and 443 are open.

**Upgrading an existing installation?** Before section 7:
- Add `AI_DATABASE_PASSWORD` to `.env.production`, also if you never use AI. Without it the new version refuses to start, and the running one stays.
- The worker deletes checks older than 35 days and errors older than 30 from its first minute on. To keep them, stop the old worker, run `sentinel run --rm migrate`, then `sentinel run --rm -T worker node packages/worker/dist/scripts/exportHistory.js checks > checks.ndjson`, and the same with `errors`.

## 1. What you need

- A Linux server with 2 CPUs, 4 GB of memory, Docker and the Compose plugin 2.24 or newer.
- A domain name whose DNS record points to the server.
- Ports 80 and 443 open. Port 22 only for you.

## 2. Settings

```bash
git clone https://github.com/riyahref/Sentinel.git /opt/sentinel
cd /opt/sentinel
cp .env.production.example .env.production
chmod 600 .env.production
```

Fill in `.env.production`. `HEARTBEAT_URL` is optional but recommended: a monitoring service elsewhere that expects a call every minute is the only thing that notices when this whole server is down. Create each secret with `openssl rand -hex 32`. The API refuses to start with a missing, short, published or placeholder secret.

The commands below use this shorthand:

```bash
alias sentinel='docker compose --env-file .env.production -f compose.production.yml'
```

Never add `docker-compose.yml` to it. That file is for development and has open ports and known passwords.

## 3. Certificate

**Let's Encrypt.** Get the first certificate while nothing uses port 80:

```bash
sentinel run --rm -p 80:80 --entrypoint certbot certbot certonly --standalone \
  -d sentinel.example.com -m you@example.com --agree-tos --no-eff-email
```

It is kept in a Docker volume, so deploys don't touch it. The `certbot` service renews it, and nginx reloads every 6 hours.

**Your own certificate.** Remove `COMPOSE_PROFILES=letsencrypt` and set `TLS_DIRECTORY` to a folder that contains `live/<domain>/fullchain.pem` and `live/<domain>/privkey.pem`.

Monitor the expiry date from outside this server, for example with a second Sentinel or a hosted checker. A dead server can't report itself.

## 4. Start

With published images, sign in to the registry once if the packages are private (`docker login ghcr.io`, with a token that can only read packages), then:

```bash
deploy/deploy.sh <full commit id>
```

Without published images, set `SENTINEL_VERSION` in `.env.production` to the output of `git rev-parse HEAD` and build on the server:

```bash
sentinel build
sentinel up -d --no-build --wait
sentinel ps
```

The `migrate` step runs first and the other services wait for it. If it fails, they don't start: read `sentinel logs migrate`.

The first start creates an admin. Without `SENTINEL_ADMIN_PASSWORD` its password is printed once: `sentinel logs api`. Afterwards remove `SENTINEL_ADMIN_PASSWORD` from the file.

## 5. Check it

1. `curl -I http://<domain>/` answers 301 to HTTPS.
2. Sign in at `https://<domain>/`.
3. Add a service. Its status appears within one interval, without reloading the page.
4. `sentinel ps` shows published ports for nginx only.
5. `sentinel exec notifier node packages/notifier/dist/scripts/notifications.js test` sends a test message to Slack.

When something looks stuck:

```bash
sentinel exec worker wget -qO- http://127.0.0.1:9103/readyz      # what the worker can't reach
sentinel exec worker wget -qO- http://127.0.0.1:9103/metrics     # Prometheus text
sentinel exec ai-worker wget -qO- http://127.0.0.1:9105/metrics  # investigations, requests and tokens
sentinel exec worker node packages/worker/dist/scripts/deadLetters.js list
sentinel exec notifier node packages/notifier/dist/scripts/notifications.js failed
```

## 6. Changing a password

**Postgres.** `POSTGRES_PASSWORD` only takes effect when the database is created. Change an existing one in both places:

```bash
sentinel exec postgres psql -U postgres -c '\password postgres'
# then set the same value in .env.production
sentinel up -d --no-build --wait
```

**The database roles of the ai-worker.** Change `AI_DATABASE_PASSWORD` in `.env.production` and run `sentinel up -d --no-build --wait`. The `migrate` step sets it in the database.

**Redis and JWT.** Change `.env.production` and run `sentinel up -d --no-build --wait`. A new `JWT_SECRET` signs everyone out.

**An account.** `sentinel exec api node packages/api/dist/scripts/resetPassword.js --email <email>`. Add `--make-admin` to restore a lost admin.

## 7. New versions and going back

`deploy/deploy.sh <full commit id>` does this, one deploy at a time:

1. Refuses if this folder has local changes, checks out the commit and downloads its images.
2. Saves the database to `backups/`. The last 5 of these files are kept. They are not encrypted and lost with the server, so they don't replace the backups below.
3. Runs the migrations and starts the new images. Expect a few seconds without the API.
4. Tests the result through nginx: the pages, a login attempt that must be refused, a new check result in the database, and that no container restarted.
5. If anything in 3 or 4 fails, starts the previous version again and exits with an error. After a success it writes the version to `.env.production`.

**Go back later** by deploying the earlier commit ID the same way. Its images are still on the server. Migrations are never undone: earlier versions work with the newer tables. Never go back to a version from before Phase 0 on a server others can reach, because it ignores roles.

**Free disk space** by removing old images by hand, but keep the previous version: `docker image ls`, then `docker rmi <image>`. Don't use `docker image prune -a`.

**Base images** (Postgres, Redis, nginx) are downloaded once. Get their security fixes with `sentinel pull nginx postgres redis && sentinel up -d --no-build --wait`.

**From GitHub.** The workflow "CD Deploy to VPS" runs the script over SSH for a commit that passed CI on `main`. It needs, in the environment `production`:

| Secret | Value |
|---|---|
| `VPS_HOST`, `VPS_PORT` | Address, and port if it isn't 22 |
| `VPS_USERNAME` | A user other than root that owns `/opt/sentinel` and is in the `docker` group. That group amounts to root, so use the account for nothing else |
| `VPS_SSH_KEY` | A private key made for this purpose |
| `VPS_KNOWN_HOSTS` | The line from `ssh-keyscan -t ed25519 <host>`, compared with `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the server |

Rehearse a deploy and a rollback on a test server before you add them. `npm run test:deploy` rehearses both in a container.

## 8. Backups

`deploy/backup.sh` dumps the database, encrypts it and copies it to other storage. Its tools run in a container.

**Set it up once:**

1. On another machine, create a key pair: `age-keygen -o sentinel-backup.key`. Keep that file in a password manager and never on this server. **Without it no backup can be read.**
2. Create a bucket with a provider or account other than the server's. Turn on **versioning or object lock**: credentials that can't delete a file can often still overwrite it. Let the bucket delete files in `daily/` after 7 days and in `weekly/` after 28 days.
3. Create credentials that can only add files to it.
4. `cp .env.backup.example .env.backup && chmod 600 .env.backup`, and fill it in with the public key and those credentials.
5. Run `deploy/backup.sh` by hand, then every night with cron:

```cron
MAILTO=you@example.com
30 2 * * * /opt/sentinel/deploy/backup.sh >/opt/sentinel/backups/last.log 2>&1 || cat /opt/sentinel/backups/last.log
```

Sentinel sends a message when the last backup is more than 26 hours old. It only knows that a backup was stored, so also look at the storage itself now and then.

Not in the backup: `.env.production`, `.env.backup`, certificates and Redis. Keep the two files in a password manager. Redis holds only checks and messages on their way.

**Test a backup every month.** Do it on another machine that has this folder and an `.env.production` with throwaway secrets, because it needs the private key:

```bash
sentinel up -d --no-build --wait postgres redis
deploy/restore.sh --check sentinel-20260101T023000Z.tar.age < sentinel-backup.key
```

It restores into a new database, compares the row counts, migrates it, starts an API on it and removes it again.

**Restore.** On a new server, first follow sections 1 to 4. Download the backup with credentials that can read, then:

```bash
deploy/restore.sh sentinel-20260101T023000Z.tar.age < sentinel-backup.key
```

- The current database is kept under another name, and the script prints how to remove it. If Sentinel doesn't start on the restored one, the script goes back to it.
- Everything since the backup is missing, at most a day.
- Everyone has to sign in again. To end access at once instead of within 15 minutes, change `JWT_SECRET` too.
- Users and service keys that were removed or replaced since the backup are back. Check them.
- Remove the private key from the server afterwards.

`deploy/restore.sh backups/before-<...>.dump` restores what `deploy.sh` saved, without a key.

## 9. Two API containers (optional)

One API is the default. A second one keeps the API reachable while the other restarts or fails, on the same server. It doesn't help when the server itself is down.

1. Add `SENTINEL_COMPOSE_OVERRIDE=compose.scale.yml` to `.env.production`. `API_INSTANCES` sets the number, 2 by default. Each may use 512 MB.
2. Change the alias from section 2, so it names both files: `alias sentinel='docker compose --env-file .env.production -f compose.production.yml -f compose.scale.yml'`.
3. `sentinel up -d --no-build --wait`. The scripts in this folder read the setting themselves.

Nothing has to be shared by hand: sessions are in Postgres, rate limits and live updates go through Redis, and both use the same `JWT_SECRET`. nginx sends each request to one of them, and to the next one when that fails before it got the request.

**Live updates need a fixed API per client.** Without WebSockets, Socket.IO sends several requests for one connection, and only the API that opened it knows it. nginx therefore chooses by the client's address (`ip_hash`) for `/socket.io/`. Behind another proxy or CDN all clients share its address and so end up at one API. That still works, but doesn't spread the load.

To go back to one, remove the setting, restore the alias and start again.

**Workers and collectors** can also run more than once, without a file: `sentinel up -d --no-build --wait --scale worker=2 --scale collector=2`. A later `deploy.sh` goes back to one of each. On one laptop, 1, 2 and 4 workers stored 117, 177 and 275 checks a second. The Slack limit of 20 messages a minute holds for each notifier process, so run one unless you need a second.
