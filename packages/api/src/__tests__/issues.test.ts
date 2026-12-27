import { randomUUID } from "crypto";
import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { signInAs } from "./credentials";

let admin: Awaited<ReturnType<typeof signInAs>>;
let viewer: Awaited<ReturnType<typeof signInAs>>;
let serviceId: string;

const addService = async (name: string) =>
  (await pool.query("INSERT INTO services (name, url) VALUES ($1, 'http://not-registered.invalid/') RETURNING id", [name])).rows[0].id;

beforeEach(async () => {
  admin = await signInAs("admin");
  viewer = await signInAs("viewer");
  serviceId = await addService("Shop");
});

interface Options { service?: string; status?: string; firstSeen?: string; lastSeen?: string; events?: number; regressed?: boolean }

/** Times are SQL intervals before now. */
async function addIssue(title: string, { service = serviceId, status = "open", firstSeen = "3 days", lastSeen = "2 hours", events = 0, regressed = false }: Options = {}): Promise<string> {
  const { rows } = await pool.query(
    `INSERT INTO issues (service_id, title, culprit, status, event_count, first_seen_at, last_seen_at, resolved_at, regressed_at)
     VALUES ($1, $2, 'total (cart)', $3, 3000000000, now() - $4::interval, now() - $5::interval,
             CASE WHEN $3 = 'resolved' THEN now() END, CASE WHEN $6 THEN now() END) RETURNING id`,
    [service, title, status, firstSeen, lastSeen, regressed]
  );
  await pool.query("INSERT INTO issue_fingerprints (service_id, algo_version, fingerprint, issue_id) VALUES ($1, 1, $2, $3)", [service, `print-${title}`, rows[0].id]);
  await pool.query("INSERT INTO error_events (service_id, issue_id, message, occurred_at) SELECT $1, $2, 'x', now() FROM generate_series(1, $3::int)", [service, rows[0].id, events]);
  return rows[0].id;
}

const list = (query = "", service = serviceId) => request(app).get(`/v1/services/${service}/issues${query}`).set(viewer.headers);
const titles = async (query = "") => (await list(query).expect(200)).body.map(({ title }: { title: string }) => title);

/** Follows the cursor to the end. */
async function allPages(url: string): Promise<string[]> {
  const seen: string[] = [];
  let cursor: string | undefined;
  do {
    const page: request.Response = await request(app).get(cursor ? `${url}&before=${encodeURIComponent(cursor)}` : url).set(viewer.headers).expect(200);
    seen.push(...page.body.map(({ id }: { id: string }) => id));
    cursor = page.headers["x-next-cursor"];
  } while (cursor);
  return seen;
}

describe("GET /v1/services/:id/issues", () => {
  it("lists the issues of one service, last seen first, and filters by status", async () => {
    const id = await addIssue("old", { lastSeen: "5 hours" });
    await addIssue("fresh", { lastSeen: "1 minute" });
    await addIssue("done", { status: "resolved", lastSeen: "3 hours" });
    await addIssue("noise", { status: "ignored", lastSeen: "4 hours" });
    await addIssue("elsewhere", { service: await addService("Blog") });
    expect(await titles()).toEqual(["fresh", "done", "noise", "old"]);
    expect(await titles("?status=open&sort=recent")).toEqual(["fresh", "old"]);
    expect(await titles("?status=resolved")).toEqual(["done"]);
    expect(await titles("?status=ignored")).toEqual(["noise"]);
    expect((await list("?status=open")).body[1]).toEqual({
      id, service_id: serviceId, title: "old", culprit: "total (cart)", status: "open", event_count: 3000000000,
      first_seen_at: expect.any(String), last_seen_at: expect.any(String), resolved_at: null, regressed_at: null,
      isNew: false, isRegressed: false, priority: 0,
    });
  });

  it("puts regressed, new and frequent issues first when sorted by priority", async () => {
    await addIssue("quiet");
    await addIssue("frequent", { events: 99 });
    await addIssue("new", { firstSeen: "2 hours", lastSeen: "1 hour" });
    await addIssue("regressed", { regressed: true });
    await addIssue("regressed and frequent", { regressed: true, events: 9 });
    await addIssue("resolved but frequent", { status: "resolved", events: 99, lastSeen: "3 hours" });
    const { body } = await list("?sort=priority").expect(200);
    expect(body.map((issue: any) => [issue.title, issue.priority, issue.isNew, issue.isRegressed])).toEqual([
      ["regressed and frequent", 50, false, true],
      ["regressed", 40, false, true],
      // Equal, so the one seen last comes first.
      ["new", 20, true, false],
      ["frequent", 20, false, false],
      ["quiet", 0, false, false],
      ["resolved but frequent", 0, false, false],
    ]);
  });

  it("pages through all of them, also when several were seen at the same moment", async () => {
    const ids: string[] = [];
    for (let n = 0; n < 7; n++) ids.push(await addIssue(`issue ${n}`));
    await pool.query("UPDATE issues SET last_seen_at = '2026-01-01T00:00:00.123456Z' WHERE title <> 'issue 6'");
    const seen = await allPages(`/v1/services/${serviceId}/issues?limit=2`);
    expect(seen).toHaveLength(7);
    expect(new Set(seen)).toEqual(new Set(ids));
  });

  it("returns the top 100 by priority and no cursor", async () => {
    await pool.query("INSERT INTO issues (service_id, title, first_seen_at, last_seen_at) SELECT $1, 'x', now(), now() FROM generate_series(1, 120)", [serviceId]);
    const response = await list("?sort=priority").expect(200);
    expect(response.body).toHaveLength(100);
    expect(response.headers["x-next-cursor"]).toBeUndefined();
  });

  it.each(["status=closed", "sort=age", "limit=0", "limit=101", "limit=x", "before=x", `before=2026-13-45T00:00:00.000000Z_${randomUUID()}`,
    `sort=priority&before=2026-01-01T00:00:00.000000Z_${randomUUID()}`, "status=open&status=resolved"])("refuses ?%s", async (query) => {
    const response = await list(`?${query}`);
    expect([response.status, response.body.error?.code]).toEqual([400, "VALIDATION_ERROR"]);
  });

  it("answers 404 for an unknown service and 400 for a bad ID", async () => {
    expect((await list("", randomUUID())).status).toBe(404);
    expect((await list("", "x")).status).toBe(400);
  });
});

describe("GET /v1/issues/:id", () => {
  const get = (id: string, rest = "") => request(app).get(`/v1/issues/${id}${rest}`).set(viewer.headers);

  it("returns the issue with its service, fingerprints and releases", async () => {
    const id = await addIssue("broken");
    await pool.query(
      `INSERT INTO error_events (service_id, issue_id, message, release, occurred_at) VALUES
       ($1, $2, 'x', '1.0', '2026-01-01T00:00:00Z'), ($1, $2, 'x', '1.0', '2026-01-03T00:00:00Z'), ($1, $2, 'x', '1.1', '2026-01-04T00:00:00Z'), ($1, $2, 'x', NULL, now())`,
      [serviceId, id]
    );
    const { body } = await get(id).expect(200);
    expect(body).toMatchObject({ id, title: "broken", service_name: "Shop", status: "open", event_count: 3000000000, isNew: false });
    expect(body.fingerprints).toEqual([{ version: 1, value: "print-broken", created_at: expect.any(String) }]);
    expect(body.releases).toEqual([
      { release: "1.1", events: 1, first_seen_at: "2026-01-04T00:00:00.000Z", last_seen_at: "2026-01-04T00:00:00.000Z" },
      { release: "1.0", events: 2, first_seen_at: "2026-01-01T00:00:00.000Z", last_seen_at: "2026-01-03T00:00:00.000Z" },
    ]);
  });

  it("pages through the events, newest first", async () => {
    const id = await addIssue("broken", { events: 45 });
    await pool.query("INSERT INTO error_events (service_id, issue_id, occurred_at, message, stack_trace, route, release, error_type) VALUES ($1, $2, now() + interval '1 minute', 'last', 'at x', '/pay', '1.1', 'Error')", [serviceId, id]);
    await addIssue("other", { events: 3 });
    const { body } = await get(id, "/events").expect(200);
    expect(body).toHaveLength(20);
    expect(body[0]).toEqual({ id: expect.any(String), occurred_at: expect.any(String), route: "/pay", message: "last", stack_trace: "at x", release: "1.1", error_type: "Error" });
    const seen = await allPages(`/v1/issues/${id}/events?limit=20`);
    expect([seen.length, new Set(seen).size]).toEqual([46, 46]);
  });

  it("refuses bad input and unknown issues", async () => {
    const id = await addIssue("broken");
    for (const rest of ["?limit=0", "?limit=51", "?before=x"]) expect((await get(id, `/events${rest}`)).status).toBe(400);
    expect([(await get("x")).status, (await get("x", "/events")).status]).toEqual([400, 400]);
    expect([(await get(randomUUID())).status, (await get(randomUUID(), "/events")).status]).toEqual([404, 404]);
  });
});

describe("PATCH /v1/issues/:id", () => {
  const patch = (id: string, body: object, user = admin) => request(app).patch(`/v1/issues/${id}`).set(user.headers).send(body);

  it("resolves, ignores and reopens, and records who did it", async () => {
    const id = await addIssue("broken", { regressed: true });
    expect((await patch(id, { status: "resolved" }).expect(200)).body).toMatchObject({ id, status: "resolved", resolved_at: expect.any(String), regressed_at: null, isRegressed: false, fingerprints: [expect.anything()] });
    expect((await patch(id, { status: "resolved" }).expect(200)).body.status).toBe("resolved");
    expect((await patch(id, { status: "ignored" }).expect(200)).body).toMatchObject({ status: "ignored", resolved_at: null });
    expect((await patch(id, { status: "open" }).expect(200)).body).toMatchObject({ status: "open", resolved_at: null, isRegressed: false });
    const { rows } = await pool.query("SELECT actor_id, action, target_type, target_id, detail FROM audit_log ORDER BY id");
    expect(rows).toEqual(
      [["open", "resolved"], ["resolved", "ignored"], ["ignored", "open"]].map(([from, to]) => ({
        actor_id: admin.id, action: "issue.status_changed", target_type: "issue", target_id: id, detail: { from, to },
      }))
    );
  });

  it("refuses viewers, bad input and unknown issues, and changes nothing", async () => {
    const id = await addIssue("broken");
    expect((await patch(id, { status: "resolved" }, viewer)).status).toBe(403);
    for (const body of [{}, { status: "closed" }, { status: null }, []]) expect((await patch(id, body)).status).toBe(400);
    expect((await patch("x", { status: "open" })).status).toBe(400);
    expect((await patch(randomUUID(), { status: "open" })).status).toBe(404);
    expect((await pool.query("SELECT status FROM issues")).rows).toEqual([{ status: "open" }]);
    expect((await pool.query("SELECT 1 FROM audit_log")).rowCount).toBe(0);
  });
});
