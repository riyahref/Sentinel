"use strict";

const fs = require("fs");
const path = require("path");
const read = (file) => fs.readFileSync(path.resolve(__dirname, "../..", file), "utf8");

// Several notifiers together can send more than 20 a minute. An operator has to know before starting a second one.
it.each(["docs/UPGRADE_NOTES.md", "docs/redesign/BACKEND_ENGINEERING_DESIGN.md"])(
  "%s says that the limit of 20 messages a minute holds for each notifier process",
  (file) => {
    expect(read(file)).toMatch(/20 messages a minute[^\n]*each notifier process/);
  }
);
