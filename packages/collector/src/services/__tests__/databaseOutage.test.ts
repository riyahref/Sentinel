import { ChildProcess, spawn } from "child_process";
import http from "http";
import path from "path";
import { AddressInfo } from "net";
import Redis from "ioredis";
import { Pool } from "pg";
import { CHECKS_STREAM_NAME } from "@sentinel/shared";
import { runMigrations } from "../../../../api/src/db/migrate";
import { eventually, startPostgres } from "../../../../../test-support/postgresContainer";

const redis = new Redis(process.env.REDIS_URL as string);
const target = http.createServer((_req, res) => res.writeHead(200).end());
let postgres: Awaited<ReturnType<typeof startPostgres>>;
let pool: Pool;
let collector: ChildProcess;
let output = "";

beforeAll(async () => {
  await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
  postgres = await startPostgres();
  pool = new Pool({ connectionString: postgres.url });
  pool.on("error", () => {});
  await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
  await redis.flushdb();
  collector = spawn(process.execPath, ["-r", "ts-node/register/transpile-only", "src/server.ts"], {
    cwd: path.resolve(__dirname, "../../.."),
    env: { ...process.env, DATABASE_URL: postgres.url, MONITOR_ALLOWED_PRIVATE_CIDRS: "127.0.0.0/8" },
  });
  collector.stdout!.on("data", (data) => (output += data));
  collector.stderr!.on("data", (data) => (output += data));
}, 60_000);

afterAll(async () => {
  collector?.kill();
  target.closeAllConnections();
  target.close();
  redis.disconnect();
  await pool?.end();
  postgres?.remove();
}, 30_000);

it("keeps running while Postgres is down, and checks again afterwards", async () => {
  await pool.query("INSERT INTO services (name, url, check_interval_seconds) VALUES ('s', $1, 1)", [
    `http://127.0.0.1:${(target.address() as AddressInfo).port}/`,
  ]);
  await pool.query("INSERT INTO check_schedules (service_id) SELECT id FROM services");
  const count = () => redis.xlen(CHECKS_STREAM_NAME);
  await eventually("the first checks", async () => (await count()) >= 2);

  postgres.stop();
  await eventually("the collector to notice", () => output.includes("Claiming due checks failed"));
  await new Promise((resolve) => setTimeout(resolve, 5000));
  expect(collector.exitCode).toBeNull();
  const during = await count();

  await postgres.start();
  await eventually("new checks", async () => (await count()) >= during + 2);
  expect(collector.exitCode).toBeNull();
  expect(output).not.toContain("postgres:postgres");
}, 120_000);
