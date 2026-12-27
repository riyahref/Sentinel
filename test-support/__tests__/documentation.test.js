"use strict";

const fs = require("fs");
const path = require("path");
const read = (file) => fs.readFileSync(path.resolve(__dirname, "../..", file), "utf8");

// Several notifiers together can send more than 20 a minute. An operator has to know before starting a second one.
it("the deployment guide says that the limit of 20 messages a minute holds for each notifier process", () => {
  expect(read("deploy/DEPLOYMENT_GUIDE.md")).toMatch(/20 messages a minute[^\n]*each notifier process/);
});
