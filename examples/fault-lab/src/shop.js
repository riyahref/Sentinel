"use strict";

/**
 * One service of the lab: a small shop, or something the shop depends on. The settings arrive as JSON in
 * SHOP. The recorder changes them while it runs, the way a deploy, an editor or an outage would.
 */

const fs = require("fs");
const http = require("http");
const https = require("https");
const { Pool } = require("pg");
const { createSentinelMiddleware } = require(`${process.env.SDK_DIR}/dist`);

const features = Object.assign({}, ...["checkout", "pricing", "catalog", "orders", "payments", "files", "mail", "invoices"].map((name) => require(`./shop/${name}`)));

const settings = JSON.parse(process.env.SHOP);
const state = { newRelease: false, newData: false, health: settings.health ?? "ok", release: settings.release };

const db = settings.DATABASE_URL && new Pool({ connectionString: settings.DATABASE_URL, max: 2, connectionTimeoutMillis: 2000 });
db?.on("error", () => {});

function report(error, url) {
  createSentinelMiddleware({ sentinelUrl: settings.sentinelUrl, apiKey: settings.apiKey, release: state.release })(error, { originalUrl: url }, null, () => {});
}

const answer = (response, status, body) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));

const run = (name) => features[name]({ db, settings, newRelease: state.newRelease, newData: state.newData });

/** What the health check does: nothing, use the features, or show a fault that leaves no error behind. */
async function health(request, response) {
  const mode = state.health;
  if (mode === "ok") return answer(response, 200, { status: "ok" });
  if (typeof mode === "number") return answer(response, mode, {});
  if (mode === "hang") return;
  if (mode === "reset") return void request.socket.destroy();
  if (mode.slowMs) return void setTimeout(() => answer(response, 200, { status: "ok" }), mode.slowMs * (0.8 + Math.random() * 0.4));
  try {
    for (const name of mode.uses) await run(name);
    answer(response, 200, { status: "ok" });
  } catch {
    answer(response, 503, { status: "unhealthy" });
  }
}

async function handle(request, response) {
  const { pathname } = new URL(request.url, "http://shop");
  if (pathname === "/health") return health(request, response);
  if (pathname === "/lab") {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { settings: changed, ...rest } = JSON.parse(body);
    Object.assign(settings, changed);
    Object.assign(state, rest);
    // A name is only looked up for a new connection.
    if (rest.disconnect) setTimeout(() => plainServer.closeAllConnections(), 100);
    if (rest.stop) setImmediate(() => process.exit(0));
    return answer(response, 200, {});
  }
  if (pathname === "/work") {
    // The shop calls this on a service it depends on.
    const { work = 200 } = state;
    if (work === "hang") return;
    if (work === "reset") return void request.socket.destroy();
    if (settings.token && request.headers.authorization !== `Bearer ${settings.token}`) return answer(response, 401, {});
    return answer(response, work, {});
  }
  const name = settings.routes?.[pathname];
  if (!name) return answer(response, 404, {});
  try {
    answer(response, 200, { result: (await run(name)) ?? null });
  } catch (error) {
    report(error, request.url);
    answer(response, 500, { error: "Internal error" });
  }
}

const listener = (request, response) => void handle(request, response).catch(() => response.destroy());
const plainServer = http.createServer(listener).listen(8080, settings.address);

if (settings.tls) {
  const load = (name) => ({ key: fs.readFileSync(`/work/${name}.key`), cert: fs.readFileSync(`/work/${name}.crt`) });
  const server = https.createServer(load(settings.tls), listener).listen(8443, settings.address);
  const timer = setInterval(() => {
    if (!state.tls) return;
    clearInterval(timer);
    server.setSecureContext(load(state.tls));
    // Open connections would go on with the old certificate.
    server.closeAllConnections();
  }, 200);
}
