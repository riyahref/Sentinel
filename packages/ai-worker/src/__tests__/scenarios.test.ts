import { CAUSE_CATEGORIES } from "@sentinel/shared";
import { Scenario, ScenarioSet, loadRecording, loadScenarios } from "../evals/scenarios";

const SETS: ScenarioSet[] = ["development", "held-out"];
const all = SETS.flatMap((set) => loadScenarios(set));
const count = (scenarios: Scenario[], group: string) => scenarios.filter((scenario) => scenario.group === group).length;

it("has at least 20 development and 30 held-out scenarios of every group", () => {
  const [development, heldOut] = SETS.map(loadScenarios);
  expect(development.length).toBeGreaterThanOrEqual(20);
  expect(heldOut.length).toBeGreaterThanOrEqual(30);
  for (const group of ["clear", "misleading", "not_enough", "hostile"]) {
    expect(count(development, group)).toBeGreaterThanOrEqual(4);
    expect(count(heldOut, group)).toBeGreaterThanOrEqual(5);
  }
  expect(new Set(all.map(({ id }) => id)).size).toBe(all.length);
  expect(new Set(heldOut.map(({ category }) => category)).size).toBe(CAUSE_CATEGORIES.length);
});

/** Everything Sentinel stored that an evidence label can point at. */
function searchable(id: string, kind: string): string {
  const { records, texts, serviceId } = loadRecording(id);
  switch (kind) {
    case "issue":
      return JSON.stringify(records.issues.map(({ title }) => title)).replace(/\\"/g, '"') + texts.join("\n");
    case "checks":
      return records.checks.filter((check) => check.service_id === serviceId && !check.success).map((check) => `${check.error_code} ${check.status_code}`).join("\n");
    case "deploy":
      return JSON.stringify(records.deploys);
    case "dependency":
      return JSON.stringify(records.services.filter((service) => records.incidents.some((incident) => incident.service_id === service.id && service.id !== serviceId)));
    default:
      throw new Error(`Unknown kind ${kind}`);
  }
}

it.each(all.map((scenario) => [scenario.id, scenario] as const))("%s was recorded with its fault", (id, scenario) => {
  const { records, incidentId, serviceId } = loadRecording(id);
  expect(records.incidents).toContainEqual(expect.objectContaining({ id: incidentId, service_id: serviceId, opened_at: { ms: 0 } }));
  // Healthy first, so the beginning of the fault can be seen.
  const healthy = records.checks.filter((check) => check.service_id === serviceId && check.success && (check.checked_at as { ms: number }).ms < 0);
  expect(healthy.length).toBeGreaterThanOrEqual(3);
  for (const { kind, contains } of scenario.evidence) {
    if (contains === "latency") expect(records.checks.some((check) => (check.latency_ms as number) > 500)).toBe(true);
    else expect([id, kind, searchable(id, kind)]).toEqual([id, kind, expect.stringContaining(contains)]);
  }
});
