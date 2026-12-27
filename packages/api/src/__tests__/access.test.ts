import { randomUUID } from "crypto";
import request from "supertest";
import app from "../app";
import { pool } from "../config/db";
import { operator, signInAs } from "./credentials";

type Rule = "public" | "viewer" | "admin" | "key";

/** Who may call each route. A new route fails the first test until it is listed here. */
const RULES: Record<string, Rule> = {
  "GET /healthz": "public",
  "POST /v1/auth/login": "public",
  "POST /v1/auth/refresh": "public",
  "POST /v1/auth/logout": "public",
  "POST /v1/auth/password": "viewer",
  "GET /v1/auth/me": "viewer",
  "GET /v1/users": "admin",
  "POST /v1/users": "admin",
  "PATCH /v1/users/:id": "admin",
  "GET /v1/services": "viewer",
  "POST /v1/services": "admin",
  "GET /v1/services/daily": "viewer",
  "GET /v1/services/:id": "viewer",
  "GET /v1/services/:id/metrics": "viewer",
  "PATCH /v1/services/:id": "admin",
  "DELETE /v1/services/:id": "admin",
  "GET /v1/services/:serviceId/alert-rules": "viewer",
  "POST /v1/services/:serviceId/alert-rules": "admin",
  "GET /v1/services/:serviceId/incidents": "viewer",
  "GET /v1/services/:serviceId/checks": "viewer",
  "GET /v1/services/:serviceId/errors": "viewer",
  "GET /v1/services/:serviceId/api-keys": "admin",
  "POST /v1/services/:serviceId/api-keys": "admin",
  "DELETE /v1/api-keys/:id": "admin",
  "GET /v1/incidents": "viewer",
  "GET /v1/incidents/:id": "viewer",
  "POST /v1/incidents/:id/acknowledge": "admin",
  "PUT /v1/incidents/:id/confirmed-cause": "admin",
  "POST /v1/deploys": "key",
  "GET /v1/services/:serviceId/deploys": "viewer",
  "GET /v1/services/:serviceId/dependencies": "viewer",
  "PUT /v1/services/:serviceId/dependencies": "admin",
  "GET /v1/incidents/:id/investigations": "viewer",
  "POST /v1/incidents/:id/investigations": "admin",
  "GET /v1/investigations/:id": "viewer",
  "PUT /v1/investigations/:id/feedback": "admin",
  "GET /v1/runbooks": "viewer",
  "GET /v1/runbooks/:id": "viewer",
  "POST /v1/runbooks": "admin",
  "PUT /v1/runbooks/:id": "admin",
  "DELETE /v1/runbooks/:id": "admin",
  "GET /v1/services/:serviceId/issues": "viewer",
  "GET /v1/issues/:id": "viewer",
  "GET /v1/issues/:id/events": "viewer",
  "PATCH /v1/issues/:id": "admin",
  "GET /v1/alert-rules/:id": "viewer",
  "PATCH /v1/alert-rules/:id": "admin",
  "DELETE /v1/alert-rules/:id": "admin",
  "POST /v1/errors": "key",
};

/** Lists every registered route by walking Express's own tables. */
function registeredRoutes(stack: any[], prefix = ""): string[] {
  return stack.flatMap((layer) => {
    if (layer.route) {
      const path = (prefix + layer.route.path).replace(/(.)\/$/, "$1");
      return Object.keys(layer.route.methods).map((method) => `${method.toUpperCase()} ${path}`);
    }
    if (!layer.handle?.stack) {
      return [];
    }
    let key = 0;
    const mountedAt = layer.regexp.source
      .replace("\\/?(?=\\/|$)", "")
      .replace(/^\^/, "")
      .replace(/\\\/\(\?:\(\[\^\\\/\]\+\?\)\)|\(\?:\\?\/?\(\[\^\\?\/\]\+\?\)\)/g, () => `/:${layer.keys[key++].name}`)
      .replace(/\\/g, "");
    return registeredRoutes(layer.handle.stack, prefix + mountedAt);
  });
}

const callRoute = (route: string, headers: Record<string, string> = {}) => {
  const [method, path] = route.split(" ");
  const url = path.replace(/:\w+/g, randomUUID());
  return request(app)[method.toLowerCase() as "get"](url).set(headers).send(method === "GET" ? undefined : {});
};

const withRule = (...rules: Rule[]) => Object.keys(RULES).filter((route) => rules.includes(RULES[route]));

it("every registered route has a rule, and every rule a route", () => {
  expect(registeredRoutes((app as any)._router.stack).sort()).toEqual(Object.keys(RULES).sort());
});

it.each(withRule("viewer", "admin", "key"))("%s refuses callers without credentials", async (route) => {
  const response = await callRoute(route);
  expect(response.body.error).toMatchObject({ code: "UNAUTHORIZED" });
  expect(response.status).toBe(401);
});

it("a viewer can call no admin route and is not refused on the others", async () => {
  const { headers } = await signInAs("viewer");
  for (const route of withRule("admin")) {
    const response = await callRoute(route, headers);
    expect([route, response.status, response.body.error?.code]).toEqual([route, 403, "FORBIDDEN"]);
  }
  for (const route of withRule("viewer")) {
    expect([route, [401, 403].includes((await callRoute(route, headers)).status)]).toEqual([route, false]);
  }
});

it("an admin is not refused on any signed-in route", async () => {
  const { headers } = await signInAs("admin");
  for (const route of withRule("viewer", "admin")) {
    expect([route, [401, 403].includes((await callRoute(route, headers)).status)]).toEqual([route, false]);
  }
});

it("a login doesn't replace a service key", async () => {
  const { headers } = await signInAs("admin");
  expect((await callRoute("POST /v1/errors", headers)).status).toBe(401);
});

it("a demoted or disabled admin loses write access at once, with a token that is still valid", async () => {
  const { id, headers } = await signInAs("admin");
  const write = () => callRoute("POST /v1/services", headers);
  expect((await write()).status).toBe(400);
  await pool.query("UPDATE users SET role = 'viewer' WHERE id = $1", [id]);
  expect((await write()).status).toBe(403);
  await pool.query("UPDATE users SET role = 'admin', disabled_at = now() WHERE id = $1", [id]);
  expect((await write()).status).toBe(401);
  await pool.query("DELETE FROM users WHERE id = $1", [id]);
  expect((await write()).status).toBe(401);
});

it("viewers don't see query strings or credentials in service URLs, admins do", async () => {
  const url = "https://user:pass@example.invalid/health?token=abc#part";
  const { rows } = await pool.query("INSERT INTO services (name, url) VALUES ('Private', $1) RETURNING id", [url]);
  for (const [role, expected] of [["viewer", "https://example.invalid/health"], ["admin", url]] as const) {
    const { headers } = await signInAs(role);
    const list = await request(app).get("/v1/services").set(headers);
    const single = await request(app).get(`/v1/services/${rows[0].id}`).set(headers);
    expect([list.body[0].url, single.body.url]).toEqual([expected, expected]);
  }
});

it("records configuration changes with the user, without URL secrets or keys", async () => {
  const { id: userId, headers } = await signInAs("admin");
  const service = await request(app)
    .post("/v1/services")
    .set(headers)
    .send({ name: "Audited", url: "http://not-registered.invalid/health?token=secret-value" });
  const rule = await request(app)
    .post(`/v1/services/${service.body.id}/alert-rules`)
    .set(headers)
    .send({ type: "consecutive_failures", config: { count: 3 } });
  await request(app).patch(`/v1/alert-rules/${rule.body.id}`).set(headers).send({ enabled: false });
  await request(app).delete(`/v1/alert-rules/${rule.body.id}`).set(headers);

  const { rows } = await pool.query("SELECT actor_type, actor_id, action, target_id, detail FROM audit_log ORDER BY id");
  const by = { actor_type: "user", actor_id: userId };
  const ruleDetail = { serviceId: service.body.id, type: "consecutive_failures", config: { count: 3 }, recoveryCount: 2 };
  expect(rows).toEqual([
    { ...by, action: "service.created", target_id: service.body.id, detail: { name: "Audited", url: "http://not-registered.invalid/health" } },
    { ...by, action: "alert_rule.created", target_id: rule.body.id, detail: { ...ruleDetail, enabled: true } },
    { ...by, action: "alert_rule.updated", target_id: rule.body.id, detail: { ...ruleDetail, enabled: false } },
    { ...by, action: "alert_rule.deleted", target_id: rule.body.id, detail: { ...ruleDetail, enabled: false } },
  ]);
  expect(JSON.stringify(rows)).not.toContain("secret-value");
  expect(JSON.stringify(rows)).not.toContain(service.body.apiKey);
});

it("GET /v1/auth/me returns the current role", async () => {
  const { id, email, headers } = await signInAs("viewer");
  const me = async () => (await request(app).get("/v1/auth/me").set(headers)).body;
  expect(await me()).toEqual({ user: { id, email, role: "viewer" } });
  await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [id]);
  expect((await me()).user.role).toBe("admin");
  const login = await request(app).post("/v1/auth/login").send(operator);
  expect(login.body.user).toMatchObject({ email: operator.email, role: "admin" });
});
