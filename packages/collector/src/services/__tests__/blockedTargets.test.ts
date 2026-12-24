import http from "http";
import path from "path";
import { AddressInfo } from "net";
import { CHECKS_STREAM_NAME, CheckResultInput } from "@sentinel/shared";

// Read when the modules below are first imported.
process.env.MONITOR_ALLOWED_PRIVATE_CIDRS = "127.0.0.1/32";

import { runMigrations } from "../../../../api/src/db/migrate";
import { pool } from "../../config/db";
import { logger } from "../../config/logger";
import { redis } from "../../config/redis";
import { cleanupAll, reloadSchedules } from "../collectorService";

let handler: http.RequestListener;
let base: string;
const target = http.createServer((req, res) => handler(req, res));

beforeAll(async () => {
  logger.level = "silent";
  await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
  await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
});

beforeEach(async () => {
  handler = (_req, res) => res.writeHead(200).end();
  await pool.query("TRUNCATE services CASCADE");
  await redis.flushdb();
});

afterEach(() => cleanupAll());

afterAll(async () => {
  target.closeAllConnections();
  await new Promise((resolve) => target.close(resolve));
  redis.disconnect();
  await pool.end();
});

/** Stores services directly, as rows from before the API checked URLs would be. */
async function check(urls: string[], timeoutMs = 2000): Promise<CheckResultInput[]> {
  const { rows } = await pool.query(
    "INSERT INTO services (name, url, timeout_ms) SELECT 'target', url, $2 FROM unnest($1::text[]) AS url RETURNING id",
    [urls, timeoutMs]
  );
  await reloadSchedules();
  const reader = redis.duplicate();
  const results = new Map<string, CheckResultInput>();
  let last = "0";
  while (results.size < urls.length) {
    const streams = await reader.xread("BLOCK", 10_000, "STREAMS", CHECKS_STREAM_NAME, last);
    if (!streams) break;
    for (const [id, fields] of streams[0][1]) {
      last = id;
      const result = JSON.parse(fields[1]) as CheckResultInput;
      results.set(result.serviceId, result);
    }
  }
  reader.disconnect();
  return rows.map(({ id }) => results.get(id)!);
}

it("E4: refuses blocked addresses stored earlier, and says why without naming the address", async () => {
  const urls = [
    "http://169.254.169.254/latest/meta-data/",
    "http://2852039166/",
    "http://[::ffff:a9fe:a9fe]/",
    "http://10.0.0.5/",
    process.env.DATABASE_URL!.replace(/^.*@(.*)\/.*$/, "http://$1/"),
  ];
  const results = await check(urls);
  for (const result of results) {
    expect(result).toMatchObject({ success: false, statusCode: null });
    expect(result.errorMessage).toMatch(/^Target is not allowed: /);
    expect(result.errorMessage).not.toMatch(/\d/);
  }
  expect(results[4].errorMessage).toContain("Sentinel's own database");
});

it("E4: refuses a redirect to a blocked address", async () => {
  handler = (_req, res) => res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" }).end();
  const [result] = await check([base]);
  expect(result).toMatchObject({ success: false, statusCode: null, errorMessage: expect.stringMatching(/^Target is not allowed/) });
});

it("still checks an allowed target and reports the usual failures", async () => {
  handler = (req, res) => {
    if (req.url === "/slow") return;
    res.writeHead(req.url === "/broken" ? 500 : 200).end();
  };
  const [good, broken, slow, refused] = await check([base, `${base}/broken`, `${base}/slow`, "http://127.0.0.1:1/"], 300);
  expect(good).toMatchObject({ success: true, statusCode: 200, errorMessage: null });
  expect(broken).toMatchObject({ success: false, statusCode: 500, errorMessage: "Expected status code 200, got 500" });
  expect(slow).toMatchObject({ success: false, statusCode: null, errorMessage: "Request timed out after 300ms" });
  expect(refused).toMatchObject({ success: false, statusCode: null, errorMessage: "Request failed (ECONNREFUSED)" });
});

it("never has more than 5 requests open to one host", async () => {
  let open = 0;
  let most = 0;
  handler = (_req, res) => {
    most = Math.max(most, ++open);
    setTimeout(() => res.writeHead(200).end(() => open--), 100);
  };
  const results = await check(Array.from({ length: 12 }, (_, n) => `${base}/${n}`));
  expect(results.every((result) => result.success)).toBe(true);
  expect(most).toBe(5);
});

it("doesn't start a second check of a service while the first is still open", async () => {
  let requests = 0;
  handler = () => {
    requests++;
  };
  // Stored before Phase 0, when a timeout could be longer than the interval.
  await pool.query(
    "INSERT INTO services (name, url, check_interval_seconds, timeout_ms) VALUES ('overlap', $1, 1, 60000)",
    [base]
  );
  await reloadSchedules();
  await new Promise((resolve) => setTimeout(resolve, 2500));
  expect(requests).toBe(1);
});
