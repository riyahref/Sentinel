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
  expect(applicationFrames(V8)).toEqual([
    { function: "<anonymous>", file: "a" },
    { function: "Cart.total", file: "lib/b" },
    { function: "<anonymous>", file: "c" },
    { function: "d", file: "app/d" },
  ]);
});

it("uses at most 5 frames, and one for a recursion", () => {
  const trace = (count: number, tail: string) =>
    ["Error: x", ...Array(count).fill("    at walk (/app/src/tree.ts:1:1)"), ...[1, 2, 3, 4].map((n) => `    at f${n} (/app/src/f.ts:1:1)`), `    at ${tail} (/app/src/f.ts:1:1)`].join("\n");
  expect(applicationFrames(trace(9, "x"))).toHaveLength(5);
  expect(fingerprint({ message: "x", stackTrace: trace(1, "a") }).value).toBe(fingerprint({ message: "x", stackTrace: trace(9, "b") }).value);
});

it.each([
  ["User 'anna' (id 42) not found", "User <value> (id <number>) not found"],
  ["can't open 'a' or 'b'", "can't open <value> or <value>"],
  ["5f0c1f0e-2a53-4a0e-9c0e-0d6f0d8f6a11 from a.b+c@mail.example.org", "<uuid> from <email>"],
  ["GET https://a.example/x?y=1 took 3.5s", "GET <url> took <number>s"],
  ["object 0xDEADBEEF at 9f8e7d6c5b4a", "object <hex> at <hex>"],
  ["connect ECONNREFUSED 10.0.0.7:5432 after 3 tries", "connect ECONNREFUSED <address>:5432 after <number> tries"],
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
  expect(fingerprint({ message: "x", stackTrace: "Error: x\n    at a (/app/src/b.ts:1:1)" })).toMatchObject({ version: 1, value: "c19b41dbe64df5a1004097ae4db113179606af2afcd1c033496700073f07e4a4" });
  expect(fingerprint({ message: "User 7 not found" })).toMatchObject({ version: 1, value: "c4520fbd40566f38727274f7a507136c639f7f48a3708c30dcc15e411cb379b3" });
});


describe("Hostile text of 32,000 characters", () => {
  const fill = (text: string) => text.repeat(Math.ceil(32_000 / text.length)).slice(0, 32_000);
  const pieces = [
    "a", "1", " ", "\t", "\n", "(", ")", ":", ":1", "/", "\\", ".", "-", "@", "a@", "a.", "'", "\"", "`", "' '", "0x", "f0", "<address>:", "1.1.1.1:",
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
