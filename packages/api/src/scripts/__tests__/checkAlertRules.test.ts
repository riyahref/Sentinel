import { pool } from "../../config/db";
import { disableUnusableRules, findProblemRules } from "../checkAlertRules";

beforeEach(async () => {
  await pool.query(`
    WITH s AS (INSERT INTO services (name, url) VALUES ('shop', 'http://localhost/') RETURNING id)
    INSERT INTO alert_rules (service_id, type, config, enabled)
    SELECT s.id, r.type, r.config::jsonb, r.enabled FROM s, (VALUES
      ('consecutive_failures', '{"count": 3}', true),
      ('consecutive_failures', '{"count": 500}', true),
      ('consecutive_failures', '{"count": "abc"}', true),
      ('latency_p95_threshold', '{"thresholdMs": "fast"}', false)
    ) AS r(type, config, enabled)`);
});

const enabledConfigs = async () =>
  (await pool.query("SELECT config FROM alert_rules WHERE enabled ORDER BY config")).rows.map((row) => row.config.count);

it("lists rules outside the limits without changing them", async () => {
  const problems = await findProblemRules();
  expect(problems.map(({ service, config, usable }) => ({ service, config, usable }))).toEqual(
    expect.arrayContaining([
      { service: "shop", config: { count: 500 }, usable: true },
      { service: "shop", config: { count: "abc" }, usable: false },
      { service: "shop", config: { thresholdMs: "fast" }, usable: false },
    ])
  );
  expect(problems).toHaveLength(3);
  expect(await enabledConfigs()).toHaveLength(3);
});

it("disables only enabled rules the worker can't evaluate", async () => {
  const disabled = await disableUnusableRules(await findProblemRules());
  expect(disabled.map((rule) => rule.config)).toEqual([{ count: "abc" }]);
  expect(await enabledConfigs()).toEqual([3, 500]);
});
