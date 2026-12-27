// Read when the modules below are first imported.
process.env.MONITOR_ALLOWED_PRIVATE_CIDRS = "127.0.0.0/8";

import http from "http";
import { AddressInfo } from "net";
import { setUpCollector, sleep, until } from "./testTarget";

const test = setUpCollector();

/** Counts requests per path. */
function countRequests(): Map<string, number> {
  const requests = new Map<string, number>();
  test.handler = (req, res) => {
    requests.set(req.url!, (requests.get(req.url!) ?? 0) + 1);
    res.writeHead(200).end();
  };
  return requests;
}

it("E14: 3 collectors run every scheduled check once", async () => {
  const requests = countRequests();
  // More than two collectors have room for.
  await test.addServices(Array.from({ length: 140 }, (_, n) => `${test.base}/${n}`));
  // Open connections, so that all three really ask at the same moment.
  await Promise.all([1, 2, 3].map(() => test.pool.query("SELECT pg_sleep(0.1)")));
  ["a", "b", "c"].forEach((name) => test.start(name));
  await until("all checks", () => requests.size === 140);
  await sleep(500);
  expect([...requests.values()].every((count) => count === 1)).toBe(true);
  const { rows } = await test.pool.query(
    "SELECT count(DISTINCT last_claimed_by)::int AS collectors, min(next_check_at) > now() + interval '20 seconds' AS later FROM check_schedules"
  );
  expect(rows[0]).toEqual({ collectors: 3, later: true });
});

it("keeps the rhythm of a service", async () => {
  const [id] = await test.addServices([test.base], { intervalSeconds: 60, dueInSeconds: -1.5 });
  test.start();
  await until("the check", async () => (await test.results()).length === 1);
  const { rows } = await test.pool.query(
    "SELECT round(extract(epoch FROM next_check_at - last_claimed_at)::numeric, 0)::int AS wait FROM check_schedules WHERE service_id = $1", [id]
  );
  // 60 seconds after it was due, not after it was claimed.
  expect([57, 58]).toContain(rows[0].wait);
});

it("after downtime it checks once, then spreads the next checks out", async () => {
  const requests = countRequests();
  await test.addServices(Array.from({ length: 20 }, (_, n) => `${test.base}/${n}`), { intervalSeconds: 60, dueInSeconds: -3600 });
  test.start();
  await until("all checks", () => requests.size === 20);
  await sleep(300);
  expect([...requests.values()].every((count) => count === 1)).toBe(true);
  const { rows } = await test.pool.query(
    `SELECT extract(epoch FROM min(next_check_at) - now())::float AS first, extract(epoch FROM max(next_check_at) - now())::float AS last,
            count(DISTINCT next_check_at)::int AS times FROM check_schedules`
  );
  expect(rows[0].first).toBeGreaterThan(25);
  expect(rows[0].last).toBeLessThanOrEqual(60);
  expect(rows[0].times).toBe(20);
});

it("claims no more than it has room for", async () => {
  const waiting: Array<() => void> = [];
  // 16 addresses, because one address gets 5 at most.
  const servers = Array.from({ length: 16 }, (_, n) =>
    http.createServer((_req, res) => void waiting.push(() => res.writeHead(200).end())).listen(0, `127.0.0.${n + 2}`)
  );
  await Promise.all(servers.map((server) => server.listening || new Promise((resolve) => server.once("listening", resolve))));
  const urls = servers.map((server, n) => `http://127.0.0.${n + 2}:${(server.address() as AddressInfo).port}/`);
  await test.addServices(Array.from({ length: 80 }, (_, n) => urls[n % 16]), { timeoutMs: 20_000 });
  test.start();
  const claimed = async () => (await test.pool.query("SELECT count(last_claimed_at)::int AS n FROM check_schedules")).rows[0].n;
  await until("50 claims", async () => (await claimed()) >= 50);
  await sleep(300);
  expect(await claimed()).toBe(50);
  expect(waiting).toHaveLength(50);
  // Room appears as soon as checks end.
  waiting.splice(0, 20).forEach((answer) => answer());
  await until("20 more claims", async () => (await claimed()) === 70);
  servers.forEach((server) => {
    server.closeAllConnections();
    server.close();
  });
});

it("the limit of 5 counts addresses, so two names for one server share it", async () => {
  let open = 0;
  let most = 0;
  test.handler = (_req, res) => {
    most = Math.max(most, ++open);
    setTimeout(() => {
      open--;
      res.writeHead(200).end();
    }, 100);
  };
  const names = ["127.0.0.1", "localhost", "LOCALHOST", "[::ffff:127.0.0.1]"];
  await test.addServices(Array.from({ length: 20 }, (_, n) => `http://${names[n % 4]}:${test.port}/${n}`));
  test.start();
  await until("all checks", async () => (await test.results()).length === 20);
  expect(most).toBe(5);
});

it("doesn't check a service again while its previous check is still open", async () => {
  let requests = 0;
  test.handler = () => void requests++;
  // Stored before Phase 0, when a timeout could be longer than the interval.
  await test.addServices([test.base], { intervalSeconds: 1, timeoutMs: 60_000 });
  test.start();
  await sleep(2500);
  expect(requests).toBe(1);
});

it("stopping waits for the checks in progress, so no result is lost", async () => {
  let asked = false;
  test.handler = (_req, res) => {
    asked = true;
    setTimeout(() => res.writeHead(200).end(), 300);
  };
  await test.addServices([test.base]);
  test.start();
  await until("the request", () => asked);
  await test.stop();
  expect(await test.results()).toHaveLength(1);
});
