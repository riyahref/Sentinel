import { applicationFrames, fingerprint, normalizeMessage } from "../fingerprint";

const V8 = `TypeError: x is not a function
    at Object.<anonymous> (/app/src/a.ts:1:2)
    at async Cart.total [as sum] (C:\\work\\src\\lib\\b.ts:3:4)
    at new Map (<anonymous>)
    at /app/node_modules/x/index.js:1:1
    at node:internal/process:5:6
    at async file:///srv/x/dist/c.mjs:7:8
    at d (webpack-internal:///(rsc)/./src/app/d.tsx?v=1:9:10)`;

it("reads the application's frames from a V8 trace", () => {
  // One line at a time, because only the first two frames of a trace count.
  expect(V8.split("\n").flatMap(applicationFrames)).toEqual([
    { function: "<anonymous>", file: "a" },
    { function: "Cart.total", file: "lib/b" },
    { function: "<anonymous>", file: "c" },
    { function: "d", file: "app/d" },
  ]);
});

it("uses the 2 innermost frames, and one for a recursion", () => {
  const trace = (depth: number, caller: string, outer: string) =>
    ["Error: x", ...Array(depth).fill("    at walk (/app/src/tree.ts:1:1)"), `    at ${caller} (/app/src/f.ts:1:1)`, `    at ${outer} (/app/src/g.ts:1:1)`].join("\n");
  const value = (...args: Parameters<typeof trace>) => fingerprint({ message: "x", stackTrace: trace(...args) }).value;
  expect(value(1, "a", "b")).toBe(value(9, "a", "c"));
  expect(value(1, "a", "b")).not.toBe(value(1, "z", "b"));
});

it("tells two errors of one function apart by their message", () => {
  const value = (message: string) => fingerprint({ message, stackTrace: `Error: ${message}\n    at check (/app/src/a.ts:1:1)` }).value;
  expect(value("Weight 3 is missing")).toBe(value("Weight 4 is missing"));
  expect(value("Weight 3 is missing")).not.toBe(value("Weight 3 is negative"));
});

it.each([
  ["/app/src/lib/a.ts", "lib/a"], ["/usr/src/app/server.js", "server"], ["/usr/src/app/dist/x/a.js", "x/a"],
  ["/srv/shop/lib/a.js", "a"], ["/home/me/shop/a.js", "a"], ["C:\\Program Files\\Shop\\src\\a.ts", "a"], ["/app/build/main.4be1aa07.js", "main"],
])("reads the file %s as %s", (path, file) => {
  expect(applicationFrames(`Error\n    at a (${path}:1:2)`)).toEqual([{ function: "a", file }]);
});

it.each([
  ["User 'anna' (id 42) not found", "User <value> (id <number>) not found"],
  ["can't open 'a' or 'b'", "can't open <value> or <value>"],
  ["5f0c1f0e-2a53-4a0e-9c0e-0d6f0d8f6a11 from a.b+c@mail.example.org", "<uuid> from <email>"],
  ["GET https://a.example/x?y=1 took 3.5s", "GET <url> took <number>s"],
  ["object 0xDEADBEEF at 9f8e7d6c5b4a", "object <id> at <id>"],
  ["connect ECONNREFUSED 10.0.0.7:5432 after 3 tries", "connect ECONNREFUSED <address>:5432 after <number> tries"],
  ["127.0.0.1:50112 is closed", "<address> is closed"],
  ["Account DE89370400440532013000 has 1048577 bytes, 20971520 allowed", "Account <id> has <number> bytes, <number> allowed"],
  ["HTTP 404, exit code 137, status code: 503, answered 502", "HTTP 404, exit code 137, status code: 503, answered 502"],
  ["Cannot read /tmp/up-1/a.mov and /b", "Cannot read <path> and /b"],
  ["getaddrinfo ENOTFOUND push-eu.example.net", "getaddrinfo ENOTFOUND <host>"],
  ["  several\n\tspaces ", "several spaces"],
  ["decade facade", "decade facade"],
])("normalises %j", (message, expected) => expect(normalizeMessage(message)).toBe(expected));

it("takes the type from the client, or else from the trace", () => {
  const type = (stackTrace: string | null, errorType?: string) => fingerprint({ message: "x", stackTrace, errorType }).errorType;
  expect(type("TypeError: x")).toBe("TypeError");
  expect(type("TypeError [ERR_INVALID_ARG_TYPE]: x")).toBe("TypeError");
  expect(type("TypeError: x", "AppError")).toBe("AppError");
  expect(type("Something went wrong: x")).toBeNull();
  expect(type(null)).toBeNull();
  const event = { message: "x", stackTrace: "TypeError: x\n    at a (/app/src/a.ts:1:1)" };
  expect(fingerprint(event).value).toBe(fingerprint({ ...event, errorType: "TypeError" }).value);
});

it("keeps its result, because stored issues depend on it", () => {
  expect(fingerprint({ message: "x", stackTrace: "Error: x\n    at a (/app/src/b.ts:1:1)" })).toMatchObject({ version: 1, value: "0ffdb172bc60297adf298c4170a61f5ccd8b4545bcb5d23a3547405b6ca8ef6b" });
  expect(fingerprint({ message: "User 7 not found" })).toMatchObject({ version: 1, value: "c58871e92381b7b6c7d098d0e1d2ae4e1ca3af9ad56e5880eed5a399a24c6a31" });
});

describe("Hostile text of 32,000 characters", () => {
  const fill = (text: string) => text.repeat(Math.ceil(32_000 / text.length)).slice(0, 32_000);
  const pieces = [
    "a", "1", " ", "\t", "\n", "(", ")", ":", ":1", "/", "\\", ".", "-", "@", "a@", "a.", "'", "\"", "`", "' '", "0x", "f0", "<address>:", "1.1.1.1:", "code ", "a1", "/a", "ENOTFOUND ",
    "at ", "    at ", "at (", "at a (", "at a (/b", "    at a (/b.js:1:1)\n", "at async ", " [as ", "/src", "http://", "a://", "a@a.", "\u0000", "\ud800", "🎈",
    "aaaaaaaa-aaaa-", "12345678-", "Error: ", "Error [", "node_modules/", "?", "\r\n",
  ];
  it.each(pieces)("%j repeated takes no longer than a normal error may", (piece) => {
    const text = fill(piece);
    const start = process.hrtime.bigint();
    for (const stackTrace of [text, `Error: x\n    at ${text}`, `Error: x\n    at a (${text})`, `Error: x\n    at a (/${text}:1:1)`]) {
      fingerprint({ message: text, stackTrace });
      fingerprint({ message: text, stackTrace: null, errorType: text.slice(0, 128) });
    }
    // 8 fingerprints. Milliseconds in practice; the limit leaves room for a busy machine.
    expect(Number(process.hrtime.bigint() - start) / 1e6).toBeLessThan(400);
  });
});
