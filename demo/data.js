"use strict";

/**
 * The invented shop that the demo shows. Times are relative to the start of the demo: `daysAgo` and `minutesAgo`
 * say when something began, `minutes` how long it lasted.
 */

const failed = (count = 3) => ({ type: "consecutive_failures", config: { count } });
const slow = (thresholdMs, sampleWindow = 10) => ({ type: "latency_p95_threshold", config: { thresholdMs, sampleWindow } });
const errors = (maxErrors, windowSeconds = 300) => ({ type: "error_rate_threshold", config: { maxErrors, windowSeconds } });

const http = (status) => ({ status, code: null, message: `Expected 200, got ${status}` });
const TIMEOUT = { status: null, code: "ETIMEDOUT", message: "The request timed out" };
const REFUSED = { status: null, code: "ECONNREFUSED", message: "connect ECONNREFUSED" };

/**
 * `latency` in ms is what a normal answer takes. `blips` is the share of single failed checks. Each outage opens
 * an incident of the service's first rule, or of the rule at `rule`, unless it is `quiet`.
 */
const SERVICES = [
  {
    host: "checkout", name: "Checkout API", path: "/health", latency: 140, interval: 60, blips: 0.0003, isDown: true,
    dependsOn: ["payments", "orders"], rules: [failed(3), slow(1500)],
    outages: [
      { minutesAgo: 47, failure: http(503) },
      { daysAgo: 6.3, minutes: 34, failure: http(500), acknowledged: 6, cause: ["bad_deploy", "Version 2026.12.18-1 read a setting that production doesn't have. Went back to the version before."] },
      { daysAgo: 19.6, minutes: 12, failure: TIMEOUT },
    ],
    deploys: [
      { minutesAgo: 55, version: "2026.12.26-2", summary: "Load prices for each cart line with its own query" },
      { daysAgo: 6.31, version: "2026.12.18-1", summary: "Read the tax rates from the new settings service" },
      { daysAgo: 13.2, version: "2026.12.11-1", summary: "Show delivery dates in the cart" },
      { daysAgo: 24.5, version: "2026.11.30-3", summary: "Update packages" },
    ],
  },
  { host: "images", name: "Image Resizer", path: "/status", latency: 1350, before: 420, slowForHours: 5, interval: 60, blips: 0.001, rules: [failed(5)], outages: [{ daysAgo: 11.4, minutes: 95, failure: http(502), acknowledged: 20 }] },
  {
    host: "payments", name: "Payments Gateway", path: "/healthz", latency: 210, interval: 30, blips: 0.0002, rules: [failed(3), slow(1200)],
    outages: [{ daysAgo: 3.55, minutes: 26, slowMs: 2600, rule: 1, acknowledged: 4, cause: ["dependency_outage", "The card network answered slowly. Its status page confirmed it."] }],
    deploys: [{ daysAgo: 8.1, version: "4.12.0", summary: "Retry declined authorisations once" }],
  },
  {
    host: "orders", name: "Orders API", path: "/health", latency: 95, interval: 60, blips: 0.0004, rules: [failed(3)],
    outages: [{ daysAgo: 15.7, minutes: 18, failure: http(500) }, { daysAgo: 22.2, minutes: 7, failure: REFUSED }],
    deploys: [{ daysAgo: 1.4, version: "318", summary: "Add an index for the list of open orders" }, { daysAgo: 9.9, version: "317" }],
  },
  { host: "catalog", name: "Product Catalog", path: "/health", latency: 60, interval: 60, blips: 0.0001, rules: [failed(3)], outages: [], deploys: [{ daysAgo: 4.2, version: "91", summary: "Cache category pages for a minute" }] },
  { host: "search", name: "Search", path: "/_health", latency: 38, interval: 30, blips: 0.0008, dependsOn: ["catalog"], rules: [failed(3), slow(800)], outages: [{ daysAgo: 8.8, minutes: 41, failure: http(503), acknowledged: 3 }] },
  { host: "accounts", name: "Customer Accounts", path: "/health", latency: 120, interval: 60, blips: 0.0002, rules: [errors(8), failed(3)], outages: [{ daysAgo: 2.3, minutes: 16, onlyErrors: true, rule: 0, acknowledged: 5 }] },
  { host: "email", name: "Email Sender", path: "/ping", latency: 75, interval: 60, blips: 0.0002, rules: [failed(3)], outages: [{ daysAgo: 27.1, minutes: 130, failure: { status: null, code: "CERT_HAS_EXPIRED", message: "certificate has expired" }, acknowledged: 48, cause: ["network_or_dns", "The certificate had expired. It now renews by itself."], undelivered: true }] },
  { host: "inventory", name: "Inventory Sync", path: "/health", latency: 180, interval: 60, blips: 0.012, rules: [failed(5)], outages: [] },
  { host: "www", name: "Web Shop", path: "/", latency: 260, interval: 30, blips: 0.0001, dependsOn: ["catalog", "search", "accounts", "checkout"], rules: [failed(2), slow(2000)], outages: [] },
  // Its checks were paused for two and a half days.
  { host: "reports", name: "Nightly Reports", path: "/health", latency: 330, interval: 300, blips: 0.0005, rules: [failed(2)], outages: [], pause: { daysAgo: 17.5, days: 2.6 } },
  { host: "loyalty", name: "Loyalty Points", path: "/health", latency: 85, interval: 60, blips: 0.0003, ageDays: 9.4, rules: [], outages: [] },
];

const at = (...frames) => frames.map((frame) => `    at ${frame}`).join("\n");

/** Reported like a real application would. Events are spread evenly from `from` to `to`, in minutes ago. */
const ERRORS = [
  {
    host: "checkout", type: "DatabaseError", message: "remaining connection slots are reserved for roles with the SUPERUSER attribute",
    stack: at("Parser.parseErrorMessage (/app/node_modules/pg-protocol/dist/parser.js:285:98)", "loadLinePrice (/app/src/cart/prices.ts:42:18)", "priceCart (/app/src/cart/prices.ts:19:5)", "postCheckout (/app/src/routes/checkout.ts:63:20)"),
    route: "POST /checkout", release: "2026.12.26-2", from: 48, to: 1, events: 38,
  },
  {
    host: "checkout", type: "TypeError", message: "Cannot read properties of undefined (reading 'postcode')",
    stack: at("formatAddress (/app/src/shipping/address.ts:27:31)", "quoteShipping (/app/src/shipping/quote.ts:14:20)", "postShipping (/app/src/routes/shipping.ts:22:18)"),
    route: "POST /shipping/quote", release: "2026.12.18-1", from: 8 * 1440, to: 190, events: 23,
  },
  {
    host: "checkout", type: "Error", message: "Missing setting TAX_SERVICE_URL",
    stack: at("requireSetting (/app/src/settings.ts:11:11)", "loadTaxRates (/app/src/tax/rates.ts:8:15)"),
    route: "GET /cart", release: "2026.12.18-1", from: 6.3 * 1440, to: 6.3 * 1440 - 30, events: 17, status: "resolved",
  },
  {
    host: "accounts", type: "JsonWebTokenError", message: "invalid signature",
    stack: at("verify (/app/node_modules/jsonwebtoken/verify.js:171:19)", "readSession (/app/src/session.ts:33:16)", "requireCustomer (/app/src/middleware/customer.ts:12:21)"),
    route: "GET /me", release: "77", from: 2.3 * 1440 + 3, to: 2.3 * 1440 - 15, events: 44,
  },
  {
    host: "accounts", type: "Error", message: "The address book of customer 48213 has 212 entries, the limit is 200",
    stack: at("assertRoom (/app/src/addresses.ts:54:11)", "addAddress (/app/src/addresses.ts:31:3)"),
    route: "POST /me/addresses", release: "77", from: 20 * 1440, to: 400, events: 9, status: "ignored",
  },
  {
    host: "images", type: "Error", message: "Input buffer contains unsupported image format",
    stack: at("Sharp.toBuffer (/app/node_modules/sharp/lib/output.js:163:17)", "resize (/app/src/resize.ts:48:22)"),
    route: "POST /resize", release: "12", from: 12 * 1440, to: 25, events: 31,
  },
  {
    host: "orders", type: "ConflictError", message: "Order 90017 was changed by someone else",
    stack: at("saveOrder (/app/src/orders/save.ts:71:13)", "patchOrder (/app/src/routes/orders.ts:40:9)"),
    route: "PATCH /orders/:id", release: "318", from: 1.3 * 1440, to: 75, events: 6,
  },
];

const RUNBOOKS = [
  {
    title: "Checkout answers with 503", services: ["checkout"], ruleTypes: ["consecutive_failures"],
    text: `# Checkout answers with 503

Checkout sends 503 when it can't get a database connection within two seconds.

## Find out

1. Open the errors of Checkout API. "remaining connection slots" means that the database is full.
2. See how many connections are open:

   select application_name, count(*) from pg_stat_activity group by 1 order by 2 desc;

3. Look at the deploys. Did one go out shortly before?

## Fix

- After a deploy: go back to the version before it. Connections are free again after about a minute.
- Without a deploy: restart one checkout container at a time.

## Afterwards

Confirm the cause on the incident, so that the next person sees it.`,
  },
  {
    title: "Payments are slow", services: ["payments"], ruleTypes: ["latency_p95_threshold"],
    text: `# Payments are slow

The gateway waits for the card network, so slow answers usually come from there.

## Find out

1. Open the status page of the card network.
2. Compare the response time of the last 24 hours with that of the last 7 days.

## Fix

- Their problem: tell support, and wait. Payments are retried once.
- Ours: look for a deploy of the last hour and go back.`,
  },
  {
    title: "A certificate has expired", services: ["email"], ruleTypes: [],
    text: `# A certificate has expired

Checks fail with CERT_HAS_EXPIRED.

1. Renew it on the server: certbot renew
2. Reload the web server.
3. Find out why the renewal didn't run: systemctl status certbot.timer`,
  },
  {
    title: "Go back to an earlier version", services: [], ruleTypes: ["consecutive_failures", "error_rate_threshold"],
    text: `# Go back to an earlier version

1. Open the service and its deploys. Note the version before the last one.
2. Run: ./deploy.sh <service> <version>
3. Wait until two checks in a row succeed. The incident then resolves by itself.`,
  },
];

module.exports = { ERRORS, RUNBOOKS, SERVICES };
