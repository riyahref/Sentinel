import { Writable } from "stream";
import { createLogger, withoutQuery } from "../logger";

function capture() {
  let text = "";
  const stream = new Writable({ write: (chunk, _encoding, done) => ((text += chunk), done()) });
  return { logger: createLogger(stream), read: () => text };
}

it("writes JSON with a level, a readable time and the message", () => {
  const { logger, read } = capture();
  logger.info({ serviceId: "s1" }, "Started");
  expect(JSON.parse(read())).toEqual({ level: 30, time: expect.stringMatching(/^\d{4}-.*Z$/), serviceId: "s1", msg: "Started" });
});

it("hides credentials at the top level and one level down", () => {
  const { logger, read } = capture();
  const secrets = {
    password: "hidden-1", currentPassword: "hidden-2", token: "hidden-3", accessToken: "hidden-4", refreshToken: "hidden-5",
    apiKey: "hidden-6", authorization: "hidden-7", cookie: "hidden-8", "x-sentinel-key": "hidden-9", connectionString: "hidden-10",
  };
  logger.info({ ...secrets, headers: secrets, email: "shown" }, "x");
  expect(read()).toContain("shown");
  expect(read()).not.toContain("hidden");
});

it.each([
  ["https://example.com/health?token=abc#part", "https://example.com/health"],
  ["https://user:pass@example.com/", "https://example.com/"],
  ["nonsense", "invalid URL"],
])("withoutQuery(%s)", (url, expected) => {
  expect(withoutQuery(url)).toBe(expected);
});
