import fs from "fs";
import path from "path";
import { Queryable } from "@sentinel/platform";
import { CauseCategory } from "@sentinel/shared";

/** The recordings of examples/fault-lab. Only for tests and evaluations; the worker itself never loads them. */
const LAB = path.resolve(__dirname, "../../../../examples/fault-lab");

export type ScenarioSet = "development" | "held-out";

export interface Scenario {
  id: string;
  group: "clear" | "misleading" | "not_enough" | "hostile";
  category: CauseCategory;
  why: string;
  evidence: { kind: string; contains: string }[];
}

interface Recording {
  incidentId: string;
  serviceId: string;
  records: Record<string, Record<string, unknown>[]>;
  texts: string[];
}

// eslint-disable-next-line @typescript-eslint/no-var-requires -- plain JavaScript, which the lab's container runs as it is
export const loadScenarios = (set: ScenarioSet): Scenario[] => require(path.join(LAB, "scenarios", set));

export const loadRecording = (id: string): Recording => JSON.parse(fs.readFileSync(path.join(LAB, "recordings", `${id}.json`), "utf8"));

/** An investigation starts this long after the incident opened, and the recordings end there too. */
export const SINCE_OPENING_MS = 60_000;

const isTime = (value: unknown): value is { ms: number } => typeof value === "object" && value !== null && Object.keys(value).join() === "ms";
const isText = (value: unknown): value is { text: number } => typeof value === "object" && value !== null && Object.keys(value).join() === "text";

/** The order satisfies the foreign keys. */
const TABLES = [
  "services", "service_dependencies", "alert_rules", "incidents", "checks", "issues", "error_events", "deploys", "runbooks", "runbook_services",
];

/** Stores the records as if the incident had opened a minute before `now`. */
export async function insertRecording(db: Queryable, recording: Recording, now = new Date()): Promise<{ incidentId: string; serviceId: string }> {
  const zero = now.getTime() - SINCE_OPENING_MS;
  const restore = (value: unknown) => (isTime(value) ? new Date(zero + value.ms).toISOString() : isText(value) ? recording.texts[value.text] : value);
  for (const table of TABLES) {
    const rows = (recording.records[table] ?? []).map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, restore(value)])));
    if (rows.length === 0) continue;
    // Table and columns come from the recording, which is part of this repository.
    const columns = Object.keys(rows[0]).map((column) => `"${column}"`).join(", ");
    await db.query(`INSERT INTO ${table} (${columns}) SELECT ${columns} FROM jsonb_populate_recordset(NULL::${table}, $1)`, [JSON.stringify(rows)]);
  }
  return { incidentId: recording.incidentId, serviceId: recording.serviceId };
}
