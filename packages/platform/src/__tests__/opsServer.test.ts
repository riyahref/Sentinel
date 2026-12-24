import http from "http";
import { AddressInfo } from "net";
import { createLogger } from "../logger";
import { Counter, startOpsServer } from "../opsServer";

const logger = createLogger();
logger.level = "silent";
const servers: http.Server[] = [];
let down = false;
let hangs = false;

afterEach(() => {
  servers.splice(0).forEach((server) => server.close());
  down = hangs = false;
});

async function start(port = 0) {
  const server = await startOpsServer({
    port, logger, timeoutMs: 100,
    checks: {
      postgres: async () => {
        if (hangs) await new Promise(() => {});
        if (down) throw new Error("password=secret refused");
      },
      redis: async () => "PONG",
    },
  });
  if (server) servers.push(server);
  return server;
}
const get = async (server: http.Server, path: string, method = "GET") => {
  const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { method });
  return { status: response.status, type: response.headers.get("content-type"), text: await response.text() };
};

it("/readyz answers 200, or 503 naming the failed dependency and nothing else", async () => {
  const server = (await start())!;
  expect(await get(server, "/readyz")).toMatchObject({ status: 200, text: '{"status":"ready","failed":[]}' });
  down = true;
  expect(await get(server, "/readyz")).toMatchObject({ status: 503, text: '{"status":"unavailable","failed":["postgres"]}' });
  hangs = true;
  expect(await get(server, "/readyz")).toMatchObject({ status: 503, text: '{"status":"unavailable","failed":["postgres"]}' });
});

it("/metrics is Prometheus text with the process and our own numbers", async () => {
  new Counter({ name: "sentinel_example_total", help: "Example" }).inc(3);
  const { status, type, text } = await get((await start())!, "/metrics");
  expect(status).toBe(200);
  expect(type).toContain("text/plain");
  expect(text).toContain("sentinel_example_total 3");
  expect(text).toContain("process_resident_memory_bytes");
});

it("answers nothing else", async () => {
  const server = (await start())!;
  expect((await get(server, "/")).status).toBe(404);
  expect((await get(server, "/metrics", "POST")).status).toBe(404);
});

it("a port in use doesn't keep the process from starting", async () => {
  const first = (await start())!;
  expect(await start((first.address() as AddressInfo).port)).toBeNull();
});
