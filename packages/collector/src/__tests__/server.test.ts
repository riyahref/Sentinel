import path from "path";
import { createDatabasePool } from "@sentinel/platform";
import { runMigrations } from "../../../api/src/db/migrate";
import { logger } from "../config/logger";

const PORT = "19502";
const saved = { ...process.env };
let exit: jest.SpyInstance;

beforeAll(async () => {
  const pool = createDatabasePool(process.env.DATABASE_URL as string, logger);
  await runMigrations(pool, path.resolve(__dirname, "../../../api/src/db/migrations"));
  await pool.query("TRUNCATE services CASCADE");
  await pool.end();
});

beforeEach(() => {
  jest.resetModules();
  exit = jest.spyOn(process, "exit").mockImplementation((() => undefined) as never);
});

afterEach(() => {
  process.env = { ...saved };
  jest.restoreAllMocks();
});

async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error("Timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

it("starts, says that it is ready, and ends cleanly when asked to stop", async () => {
  process.env.METRICS_PORT = PORT;
  const listeners = process.listeners("SIGTERM");
  require("../server");
  await until(() => fetch(`http://127.0.0.1:${PORT}/readyz`).then((response) => response.status === 200, () => false));
  await until(() => process.listeners("SIGTERM").length > listeners.length);
  expect(exit).not.toHaveBeenCalled();

  process.emit("SIGTERM");
  await until(() => exit.mock.calls.length > 0);
  expect(exit).toHaveBeenCalledWith(0);
  expect((require("../config/db") as typeof import("../config/db")).pool.ended).toBe(true);
});

it("refuses to start with settings that can't work, and names them without their values", () => {
  process.env.MONITOR_MAX_IN_FLIGHT = "-7";
  delete process.env.REDIS_URL;
  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  exit.mockImplementation(() => {
    throw new Error("exit");
  });
  expect(() => require("../config/env")).toThrow("exit");
  expect(exit).toHaveBeenCalledWith(1);
  expect(error.mock.calls[0][0]).toMatch(/REDIS_URL.*MONITOR_MAX_IN_FLIGHT/);
  expect(error.mock.calls[0][0]).not.toContain("-7");
});

it.each([
  [undefined, 1],
  ["", 0],
  ["10.0.0.0/8", 0],
])("with allowed ranges %p it warns %i times that private networks are open", (ranges, warnings) => {
  if (ranges === undefined) delete process.env.MONITOR_ALLOWED_PRIVATE_CIDRS;
  else process.env.MONITOR_ALLOWED_PRIVATE_CIDRS = ranges;
  const { logger: fresh } = require("../config/logger") as typeof import("../config/logger");
  const warn = jest.spyOn(fresh, "warn").mockImplementation(() => {});
  (require("../config/targets") as typeof import("../config/targets")).warnIfPrivateTargetsAreOpen();
  expect(warn).toHaveBeenCalledTimes(warnings);
});
