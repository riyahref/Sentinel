/**
 * Writes history to standard output as one JSON object per line, oldest first within a service. Use it
 * before rows reach the end of their retention: checks 35 days, errors 30 days.
 *
 *   node dist/scripts/exportHistory.js checks|errors [--before 2026-12-01] > checks.ndjson
 */
import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

import { once } from "events";
import { pool } from "../config/db";
import { listServiceIds } from "../repositories/retentionRepository";

const TABLES = {
  checks: { name: "checks", time: "checked_at" },
  errors: { name: "error_events", time: "occurred_at" },
};

interface Row {
  /** With all digits Postgres stores, which a Date would cut off. */
  at: string;
  row: { id: string };
}

/** Pages by time and ID, so the export holds no transaction open for its whole duration. */
async function readPage(
  { name, time }: { name: string; time: string },
  serviceId: string,
  before: Date,
  last: Row | undefined,
  size: number
): Promise<Row[]> {
  const { rows } = await pool.query<Row>(
    `SELECT ${time}::text AS at, to_jsonb(t) AS row FROM ${name} t
     WHERE service_id = $1 AND ${time} < $2 AND ($3::timestamptz IS NULL OR (${time}, id) > ($3, $4::uuid))
     ORDER BY ${time}, id LIMIT $5`,
    [serviceId, before, last?.at ?? null, last?.row.id ?? null, size]
  );
  return rows;
}

export async function run(
  args: string[],
  write: (line: string) => Promise<void>,
  report: (line: string) => void,
  pageSize = 5000
): Promise<number> {
  const [kind, option, value] = args;
  const table = Object.hasOwn(TABLES, kind ?? "") ? TABLES[kind as keyof typeof TABLES] : undefined;
  const before = option === "--before" ? new Date(value) : new Date();
  if (!table || (option && option !== "--before") || Number.isNaN(before.getTime())) {
    report("Usage: exportHistory.js checks|errors [--before <date>]");
    return 1;
  }
  let count = 0;
  for (const serviceId of await listServiceIds()) {
    let last: Row | undefined;
    do {
      const rows = await readPage(table, serviceId, before, last, pageSize);
      for (const { row } of rows) await write(JSON.stringify(row));
      count += rows.length;
      last = rows.length === pageSize ? rows[rows.length - 1] : undefined;
    } while (last);
  }
  report(`Exported ${count} rows`);
  return 0;
}

if (require.main === module) {
  // Waits for a slow reader instead of keeping everything in memory.
  const write = async (line: string) => {
    if (!process.stdout.write(`${line}\n`)) await once(process.stdout, "drain");
  };
  run(process.argv.slice(2), write, (line) => console.error(line)).then(
    async (code) => {
      await pool.end();
      process.exitCode = code;
    },
    (error) => {
      console.error(`Failed: ${error.message}`);
      process.exit(1);
    }
  );
}
