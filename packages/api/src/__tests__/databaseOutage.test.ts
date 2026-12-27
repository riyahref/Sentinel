import { ChildProcess, execFileSync, spawn } from "child_process";
import crypto from "crypto";
import net from "net";
import path from "path";

/**
 * Runs the real API process against a Postgres container of its own, so the shared test server stays
 * up for the other suites.
 */
const container = `sentinel-disposable-test-outage-${process.pid}-${crypto.randomBytes(3).toString("hex")}`;
const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8", stdio: "pipe" }).trim();

let api: ChildProcess;
let output = "";
let base: string;

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

async function eventually<T>(what: string, attempt: () => Promise<T | undefined> | T | undefined): Promise<T> {
  const deadline = Date.now() + 45_000;
  for (;;) {
    const value = await Promise.resolve().then(attempt).catch(() => undefined);
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}. API output:\n${output}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

const postgresReady = () =>
  eventually("Postgres", () => docker("exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"));

beforeAll(async () => {
  const [databasePort, apiPort] = [await freePort(), await freePort()];
  docker(
    "run", "-d", "--name", container, "--label", "dev.sentinel.disposable=true",
    "-e", "POSTGRES_PASSWORD=postgres", "-e", "POSTGRES_DB=sentinel_test",
    "-p", `127.0.0.1:${databasePort}:5432`, "postgres:16-alpine", "-c", "sentinel.disposable=on"
  );
  await postgresReady();

  base = `http://127.0.0.1:${apiPort}`;
  api = spawn(process.execPath, ["-r", "ts-node/register/transpile-only", "src/server.ts"], {
    cwd: path.resolve(__dirname, "../.."),
    env: {
      ...process.env,
      PORT: String(apiPort),
      DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${databasePort}/sentinel_test`,
    },
  });
  api.stdout!.on("data", (data) => (output += data));
  api.stderr!.on("data", (data) => (output += data));
  await eventually("the API", async () => ((await fetch(`${base}/healthz`)).ok ? true : undefined));
}, 100_000);

afterAll(() => {
  api?.kill();
  docker("rm", "-f", "-v", container);
}, 30_000);

it("answers 503 while Postgres is down and recovers without a restart", async () => {
  const signIn = await fetch(`${base}/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: process.env.SENTINEL_ADMIN_EMAIL, password: process.env.SENTINEL_ADMIN_PASSWORD }),
  });
  const { accessToken } = (await signIn.json()) as { accessToken: string };
  const list = () => fetch(`${base}/v1/services`, { headers: { Authorization: `Bearer ${accessToken}` } });
  expect((await list()).status).toBe(200);

  docker("stop", "-t", "5", container);
  for (let n = 0; n < 5; n++) {
    const response = await list();
    expect(await response.json()).toEqual({
      error: { code: "UNAVAILABLE", message: expect.any(String), requestId: expect.any(String) },
    });
    expect(response.status).toBe(503);
  }
  const ingest = await fetch(`${base}/v1/errors`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Sentinel-Key": "sen_any" },
    body: JSON.stringify({ message: "during the outage" }),
  });
  expect(ingest.status).toBe(503);

  docker("start", container);
  await postgresReady();
  await eventually("recovery", async () => ((await list()).status === 200 ? true : undefined));
  expect(api.exitCode).toBeNull();
  expect(output).not.toContain("postgres:postgres");
}, 120_000);
