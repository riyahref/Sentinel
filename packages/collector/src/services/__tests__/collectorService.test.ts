import http from "http";
import path from "path";
import { AddressInfo } from "net";
import { CHECKS_STREAM_NAME, checkResultSchema } from "@sentinel/shared";
import { runMigrations } from "../../../../api/src/db/migrate";
import { pool } from "../../config/db";
import { logger } from "../../config/logger";
import { redis } from "../../config/redis";
import { cleanupAll, reloadSchedules } from "../collectorService";

const target = http.createServer((_req, res) => res.writeHead(204).end());

beforeAll(async () => {
  logger.level = "silent";
  await runMigrations(pool, path.resolve(__dirname, "../../../../api/src/db/migrations"));
  await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
});

beforeEach(async () => {
  await pool.query("TRUNCATE services CASCADE");
  await redis.flushdb();
});

afterEach(() => cleanupAll());

afterAll(async () => {
  await new Promise((resolve) => target.close(resolve));
  redis.disconnect();
  await pool.end();
});

it("checks a stored service and publishes a valid result", async () => {
  const url = `http://127.0.0.1:${(target.address() as AddressInfo).port}/`;
  const { rows } = await pool.query(
    "INSERT INTO services (name, url, expected_status_code) VALUES ('target', $1, 204) RETURNING id",
    [url]
  );

  await reloadSchedules();
  const blocking = redis.duplicate();
  const streams = await blocking.xread("COUNT", 1, "BLOCK", 3000, "STREAMS", CHECKS_STREAM_NAME, "0");
  blocking.disconnect();

  const [, fields] = streams![0][1][0];
  const result = checkResultSchema.parse(JSON.parse(fields[1]));
  expect(result).toMatchObject({ serviceId: rows[0].id, statusCode: 204, success: true });
});
