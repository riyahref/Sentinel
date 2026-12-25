"use strict";

/**
 * A throwaway Linux server for the deploy and backup tests: a Docker container that runs its own Docker,
 * with a registry and a git origin inside. Nothing it does can reach other containers on this machine.
 */

const { execFileSync, spawnSync } = require("child_process");
const { randomBytes } = require("crypto");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const SERVICES = ["api", "collector", "worker", "notifier", "ai-worker", "dashboard", "backup"];
const BASE_IMAGES = ["nginx:1.28-alpine", "postgres:16-alpine", "redis:7-alpine", "registry:2"];
const DOMAIN = "sentinel.test";
const secret = () => randomBytes(24).toString("hex");

class TestServer {
  constructor(name) {
    this.name = `sentinel-disposable-${name}-${process.pid}`;
    this.admin = { email: "admin@sentinel.test", password: secret() };
  }

  /** Runs a bash script on the server and returns { status, output }. */
  try(script, input) {
    const result = spawnSync("docker", ["exec", "-i", "-w", "/opt/sentinel", this.name, "bash", "-c", script], {
      encoding: "utf8",
      input: input ?? "",
      maxBuffer: 64 * 1024 * 1024,
    });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  }

  run(script, input) {
    const { status, output } = this.try(script, input);
    if (status !== 0) throw new Error(`exit ${status} from: ${script}\n${output.slice(-4000)}`);
    return output.trim();
  }

  start(images = []) {
    execFileSync("docker", ["run", "-d", "--privileged", "--name", this.name, "-w", "/opt", "docker:29-dind", "dockerd", "-H", "unix:///var/run/docker.sock"], { stdio: "ignore" });
    execFileSync("docker", ["exec", this.name, "sh", "-c", "mkdir -p /opt/sentinel && apk add -q bash git curl openssl flock coreutils findutils && until docker info >/dev/null 2>&1; do sleep 1; done"]);
    const all = [...SERVICES.map((service) => `sentinel-stack/${service}:test`), ...images, ...BASE_IMAGES];
    for (const image of BASE_IMAGES) {
      if (spawnSync("docker", ["image", "inspect", image], { stdio: "ignore" }).status !== 0) {
        execFileSync("docker", ["pull", "-q", image], { stdio: "ignore" });
      }
    }
    // A shell pipe, because Node would hold several gigabytes in memory.
    const load = spawnSync(`docker save ${all.join(" ")} | docker exec -i ${this.name} docker load -q`, { shell: true, encoding: "utf8" });
    if (load.status !== 0) throw new Error(load.stderr);

    execFileSync("docker", ["cp", path.join(ROOT, "deploy"), `${this.name}:/srv/deploy`], { stdio: "ignore" });
    for (const file of ["compose.production.yml", ".gitignore"]) {
      execFileSync("docker", ["cp", path.join(ROOT, file), `${this.name}:/srv/${file}`], { stdio: "ignore" });
    }
    this.run(`
      set -e
      docker run -d --name registry -p 127.0.0.1:5000:5000 registry:2 >/dev/null
      git config --global user.name test; git config --global user.email test@sentinel.test
      git config --global init.defaultBranch main; git config --global safe.directory '*'
      git init -q --bare /srv/origin.git
      git clone -q /srv/origin.git /srv/work 2>/dev/null
      cp -r /srv/deploy /srv/compose.production.yml /srv/.gitignore /srv/work/
      find /srv/work/deploy -name '*.sh' -exec sed -i 's/\\r$//' {} + -exec chmod +x {} +
      mkdir -p /etc/sentinel/tls/live/${DOMAIN}
      openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -subj /CN=${DOMAIN} \
        -addext subjectAltName=DNS:${DOMAIN} -keyout /etc/sentinel/tls/live/${DOMAIN}/privkey.pem \
        -out /etc/sentinel/tls/live/${DOMAIN}/fullchain.pem 2>/dev/null
    `);
  }

  /** Commits a new version and publishes its images. `images` replaces some of the tested ones. */
  release(message, images = {}) {
    // An older version may not have all of them.
    const services = Object.keys(images).length > 0 ? Object.keys(images) : SERVICES;
    return this.run(`
      set -e
      cd /srv/work && echo '# ${message}' >> compose.production.yml && git add -A && git commit -qm '${message}' && git push -q origin main
      version=$(git rev-parse HEAD)
      ${services.map((service) => {
        const target = `localhost:5000/sentinel/${service}:$version`;
        return `(docker tag ${images[service] ?? `sentinel-stack/${service}:test`} ${target} && docker push -q ${target} && docker rmi ${target}) >/dev/null`;
      }).join("\n")}
      echo $version
    `);
  }

  /** Follows the deployment guide: clone, settings, certificate. */
  install(extraSettings = {}) {
    const settings = {
      SENTINEL_DOMAIN: DOMAIN,
      SENTINEL_IMAGE_PREFIX: "localhost:5000/sentinel",
      SENTINEL_VERSION: "",
      TLS_DIRECTORY: "/etc/sentinel/tls",
      POSTGRES_PASSWORD: secret(),
      REDIS_PASSWORD: secret(),
      AI_DATABASE_PASSWORD: secret(),
      JWT_SECRET: secret(),
      SENTINEL_ADMIN_EMAIL: this.admin.email,
      SENTINEL_ADMIN_PASSWORD: this.admin.password,
      MONITOR_ALLOWED_PRIVATE_CIDRS: "",
      SLACK_WEBHOOK_URL: "",
      ...extraSettings,
    };
    this.run("git clone -q /srv/origin.git . && umask 077 && cat > .env.production", Object.entries(settings).map(([name, value]) => `${name}=${value}\n`).join(""));
  }

  deploy(version) {
    return this.try(`CURL_CA_BUNDLE=/etc/sentinel/tls/live/${DOMAIN}/fullchain.pem deploy/deploy.sh ${version}`);
  }

  compose(command) {
    return this.run(`docker compose --env-file .env.production -f compose.production.yml ${command}`);
  }

  sql(query) {
    return this.run(`docker compose --env-file .env.production -f compose.production.yml exec -T postgres psql -U postgres -d sentinel -XAt -v ON_ERROR_STOP=1`, query);
  }

  /** Calls the API through nginx. */
  call(method, pathname, { token, body } = {}) {
    const output = this.run(
      `curl -sS --cacert /etc/sentinel/tls/live/${DOMAIN}/fullchain.pem --resolve ${DOMAIN}:443:127.0.0.1 -X ${method} -w '\\n%{http_code}' ` +
        `-H 'Content-Type: application/json' ${token ? `-H 'Authorization: Bearer ${token}'` : ""} ${body ? "-d @-" : ""} https://${DOMAIN}${pathname}`,
      body && JSON.stringify(body)
    );
    const at = output.lastIndexOf("\n");
    const text = output.slice(0, at);
    return { status: Number(output.slice(at + 1)), body: text ? JSON.parse(text) : null };
  }

  signIn() {
    const { status, body } = this.call("POST", "/v1/auth/login", { body: this.admin });
    if (status !== 200) throw new Error(`Login answered ${status}`);
    return body.accessToken;
  }

  remove() {
    execFileSync("docker", ["rm", "-f", "-v", this.name], { stdio: "ignore" });
  }
}

function step(name) {
  console.log(`- ${name}`);
}

/** Runs the test and always removes the server, unless --keep is given. */
async function withTestServer(name, images, test) {
  const server = new TestServer(name);
  try {
    step("starting a throwaway server");
    server.start(images);
    await test(server);
  } finally {
    if (process.argv.includes("--keep")) console.log(`Kept ${server.name}`);
    else server.remove();
  }
}

module.exports = { withTestServer, step };
