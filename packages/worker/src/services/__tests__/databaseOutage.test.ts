import { ChildProcess, spawn } from "child_process";
import path from "path";
import Redis from "ioredis";
import { Pool } from "pg";
import { CHECKS_STREAM_NAME } from "@sentinel/shared";
import { listDeadLetters } from "@sentinel/platform";
import { runMigrations } from "../../../../api/src/db/migrate";
import { eventually, startPostgres } from "../../../../../test-support/postgresContainer";

const redis = new Redis(process.env.REDIS_URL as string);
let postgres: Awaited<ReturnType<typeof startPostgres>>;
let pool: Pool;
let worker: ChildProcess;
let output = "";

beforeAll(async () => {
  postgres = await startPostgres();
  pool = new Pool({ connectionString: postgres.url });
  pool.on("error", () => {});
  await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
  await redis.flushdb();
  worker = spawn(process.execPath, ["-r", "ts-node/register/transpile-only", "src/server.ts"], {
    cwd: path.resolve(__dirname, "../../.."),
    env: { ...process.env, DATABASE_URL: postgres.url },
  });
  worker.stdout!.on("data", (data) => (output += data));
  worker.stderr!.on("data", (data) => (output += data));
}, 60_000);

afterAll(async () => {
  worker?.kill();
  redis.disconnect();
  await pool?.end();
  postgres?.remove();
}, 30_000);

it("keeps running while Postgres is down, and stores every check afterwards", async () => {
  const { rows } = await pool.query("INSERT INTO services (name, url) VALUES ('s', 'http://localhost/') RETURNING id");
  let sent = 0;
  const send = () =>
    redis.xadd(CHECKS_STREAM_NAME, "*", "payload", JSON.stringify({
      serviceId: rows[0].id, checkedAt: new Date(Date.now() + sent++).toISOString(), latencyMs: 5, success: true,
    }));
  const allStored = async () => (await pool.query("SELECT count(*)::int AS n FROM checks")).rows[0].n === sent;

  await send();
  await eventually("the first check", allStored);

  postgres.stop();
  // More than the 5 deliveries after which a message is given up.
  for (let n = 0; n < 20; n++) await send();
  await eventually("the worker to notice", () => output.includes("reading pauses"));
  await new Promise((resolve) => setTimeout(resolve, 5000));
  expect(worker.exitCode).toBeNull();

  await postgres.start();
  await eventually("all checks", allStored);
  expect(worker.exitCode).toBeNull();
  expect(await listDeadLetters(redis, CHECKS_STREAM_NAME)).toEqual([]);
  expect(output).not.toContain("postgres:postgres");
}, 120_000);
