const fs = require("fs");
const path = require("path");

const workflow = fs.readFileSync(path.resolve(__dirname, "../../.github/workflows/deploy.yml"), "utf8");

it("starts a deploy only by hand", () => {
  const triggers = /^on:\s*\r?\n((?:[ \t]+.*\r?\n)+)/m.exec(workflow)[1];
  const names = triggers.match(/^ {2}\w+(?=:)/gm).map((name) => name.trim());
  expect(names).toEqual(["workflow_dispatch"]);
});
