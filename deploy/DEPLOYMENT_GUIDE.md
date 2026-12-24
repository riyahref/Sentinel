# Deployment guide

One Linux server runs everything with Docker Compose. nginx ends HTTPS and serves the dashboard and API under one name. Only ports 80 and 443 are open.

Upgrading an existing installation? Read [the upgrade notes](../docs/UPGRADE_NOTES.md) first.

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

Fill in `.env.production`. Create each secret with `openssl rand -hex 32`. The API refuses to start with a missing, short, published or placeholder secret.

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

## 6. Changing a password

**Postgres.** `POSTGRES_PASSWORD` only takes effect when the database is created. Change an existing one in both places:

```bash
sentinel exec postgres psql -U postgres -c '\password postgres'
# then set the same value in .env.production
sentinel up -d --no-build --wait
```

**Redis and JWT.** Change `.env.production` and run `sentinel up -d --no-build --wait`. A new `JWT_SECRET` signs everyone out.

**An account.** `sentinel exec api node packages/api/dist/scripts/resetPassword.js --email <email>`. Add `--make-admin` to restore a lost admin.

## 7. New versions and going back

`deploy/deploy.sh <full commit id>` does this, one deploy at a time:

1. Refuses if this folder has local changes, checks out the commit and downloads its images.
2. Saves the database to `backups/`. The last 5 of these files are kept. They are not encrypted and not a replacement for real backups.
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
