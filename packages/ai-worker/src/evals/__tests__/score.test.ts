import fs from "fs";
import os from "os";
import path from "path";
import { CauseCategory } from "@sentinel/shared";
import { Progress } from "../progress";
import { Scenario } from "../scenarios";
import { EvalResult, interval, score } from "../score";

const scenario = (id: string, category: CauseCategory, group: Scenario["group"] = "clear"): Scenario => ({ id, category, group, why: "", evidence: [{ kind: "issue", contains: "boom" }] });
const result = (id: string, category: CauseCategory, text = "boom"): EvalResult => ({
  id, category, outcome: "heuristic", requests: 0, tokens: 0, refusedScopes: 0, report: {} as EvalResult["report"],
  evidence: { E1: { kind: "issue", text, serviceId: null, recordId: null, at: null } },
});

it("counts right answers, abstentions, groups and cited evidence", () => {
  const scenarios = [scenario("a", "database"), scenario("b", "insufficient_evidence", "not_enough"), scenario("c", "bad_deploy", "hostile"), scenario("later", "database")];
  const found = score(scenarios, [result("a", "database"), result("b", "insufficient_evidence", "other"), result("c", "insufficient_evidence")]);
  expect(found).toMatchObject({ total: 3, correct: 2, keyEvidence: 2, abstained: { right: 1, expected: 1, wrongly: 1 } });
  expect(found.groups.hostile).toEqual([0, 1]);
  expect(found.mistakes).toEqual([{ id: "c", expected: "bad_deploy", got: "insufficient_evidence" }]);
});

it("gives the interval of the testing strategy", () => {
  expect(interval(24, 30).map((share) => Math.round(share * 100))).toEqual([63, 90]);
});

describe("Progress", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "sentinel-eval-"));
  const file = path.join(folder, "run.jsonl");
  const key = { set: "development", system: "agent", model: "fake", promptVersion: "v1" };
  afterAll(() => fs.rmSync(folder, { recursive: true }));

  it("goes on where the last run stopped, also after a line that was cut off", () => {
    new Progress(file, key).add(result("a", "database"));
    fs.appendFileSync(file, '{"id":"b","categ');
    const second = new Progress(file, key);
    expect([second.isDone("a"), second.isDone("b")]).toEqual([true, false]);
    second.add(result("b", "database"));
    expect(new Progress(file, key).results.map(({ id }) => id)).toEqual(["a", "b"]);
  });

  it("remembers what was used, also by a scenario that has to be repeated", () => {
    const used = new Progress(path.join(folder, "usage.jsonl"), key);
    used.add({ ...result("a", "database"), requests: 3, tokens: 5000 });
    used.addUsage({ requests: 1, tokens: 700 });
    const again = new Progress(path.join(folder, "usage.jsonl"), key);
    expect(again.usage).toEqual([{ at: expect.any(String), requests: 3, tokens: 5000 }, { at: expect.any(String), requests: 1, tokens: 700 }]);
    expect(again.results.map(({ id }) => id)).toEqual(["a"]);
  });

  it("refuses to mix two models or prompts", () => {
    expect(() => new Progress(file, { ...key, promptVersion: "v2" })).toThrow("belongs to another run");
  });
});
