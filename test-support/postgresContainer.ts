import { execFileSync } from "child_process";
import crypto from "crypto";
import net from "net";

const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8", stdio: "pipe" }).trim();

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

/** Repeats `attempt` until it returns something other than undefined or false. */
export async function eventually<T>(what: string, attempt: () => Promise<T> | T, timeoutMs = 45_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await Promise.resolve().then(attempt).catch(() => undefined);
    if (value !== undefined && value !== false) return value as T;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** A Postgres that only this test uses, so stopping it doesn't disturb the other suites. */
export async function startPostgres() {
  const name = `sentinel-disposable-test-outage-${process.pid}-${crypto.randomBytes(3).toString("hex")}`;
  const port = await freePort();
  docker(
    "run", "-d", "--name", name, "--label", "dev.sentinel.disposable=true",
    "-e", "POSTGRES_PASSWORD=postgres", "-e", "POSTGRES_DB=sentinel_test",
    "-p", `127.0.0.1:${port}:5432`, "postgres:16-alpine", "-c", "sentinel.disposable=on"
  );
  const ready = () => eventually("Postgres", () => docker("exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"));
  await ready();
  return {
    url: `postgres://postgres:postgres@127.0.0.1:${port}/sentinel_test`,
    stop: () => void docker("stop", "-t", "5", name),
    start: async () => {
      docker("start", name);
      await ready();
    },
    remove: () => void docker("rm", "-f", "-v", name),
  };
}
