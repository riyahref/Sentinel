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
    { function: "total", file: "lib/b" },
    { function: "<anonymous>", file: "c" },
    { function: "d", file: "app/d" },
  ]);
});

const value = (message: string, ...frames: string[]) =>
  fingerprint({ message, stackTrace: ["Error: x", ...frames.map((frame) => `    at ${frame}`)].join("\n") }).value;

it("uses the place of the error, and the caller only for shared code", () => {
  const total = "total (/app/src/cart.ts:1:1)";
  expect(value("x", total, "a (/app/src/a.ts:1:1)")).toBe(value("x", total, "b (/app/src/b.ts:1:1)"));
  for (const shared of ["round (/app/src/lib/math.ts:1:1)", "query (/app/src/db/pool.ts:1:1)", "assertOpen (/app/src/shop.ts:1:1)"]) {
    expect(value("x", shared, "a (/app/src/a.ts:1:1)")).not.toBe(value("x", shared, "b (/app/src/b.ts:1:1)"));
    expect(value("x", shared, "a (/app/src/a.ts:1:1)", total)).toBe(value("x", shared, "a (/app/src/a.ts:9:9)"));
  }
});

it("counts a recursion once, and ignores the object a method was called on", () => {
  const walk = "walk (/app/src/lib/tree.ts:1:1)";
  expect(value("x", walk, "a (/app/src/a.ts:1:1)")).toBe(value("x", walk, walk, walk, "a (/app/src/a.ts:1:1)"));
  expect(value("x", "Cart.total (/app/src/a.ts:1:1)")).toBe(value("x", "Proxy.total (/app/src/a.ts:1:1)"));
});

it("tells two errors of one function apart by their message", () => {
  const check = "check (/app/src/a.ts:1:1)";
  expect(value("Weight 3 is missing", check)).toBe(value("Weight 4 is missing", check));
  expect(value("Weight 3 is missing", check)).not.toBe(value("Weight 3 is negative", check));
});

it.each([
  ["/app/src/lib/a.ts", "lib/a"], ["/usr/src/app/server.js", "server"], ["/usr/src/app/dist/x/a.js", "x/a"],
  ["/srv/shop/lib/a.js", "a"], ["/home/me/shop/a.js", "a"], ["C:\\Program Files\\Shop\\src\\a.ts", "a"], ["/app/build/main.4be1aa07.js", "main"],
])("reads the file %s as %s", (path, file) => {
  expect(applicationFrames(`Error\n    at a (${path}:1:2)`)).toEqual([{ function: "a", file }]);
});

it.each([
  ["User 'anna' (id 42) not found", "User <?> (id <?>) not found"],
  ["can't open 'a' or 'b'", "can't open <?> or <?>"],
  ["5f0c1f0e-aaaa-4a0e-bbbb-0d6f0d8f6a11 from a.b+c@mail.example.org", "<?> from <?>"],
  ["GET https://a.example/x?y=1 took 3.5s", "GET <?> took <?>"],
  ["object 0xDEADBEEF at 9f8e7d6c5b4a", "object <?> at <?>"],
  ["ran 95min, 1h30m or 512MB", "ran <?> or <?>"],
  ["at 2026-12-25 09:30, chunks 4, 8, 15", "at <?>, chunks <?>"],
  ["Account DE89370400440532013000 of 1048577", "Account <?> of <?>"],
  ["connect ECONNREFUSED 10.0.0.7:5432 after 3 tries", "connect ECONNREFUSED <?> port fedc after <?> tries"],
  ["127.0.0.1:50112 is closed", "<?> is closed"],
  ["HTTP 404, exit code 137, status code: 503, answered 502", "HTTP eae, exit code bdh, status code fad, answered fac"],
  ['violates unique constraint "users_email_key"', "violates unique constraint users_email_key"],
  ["Cannot read /tmp/up-1/a.mov and /b", "Cannot read <?> and /b"],
  ["getaddrinfo ENOTFOUND push-eu.example.net", "getaddrinfo ENOTFOUND <?>"],
  ["  several\n\tspaces ", "several spaces"],
  ["decade facade", "decade facade"],
])("normalises %j", (message, expected) => expect(normalizeMessage(message)).toBe(expected));

it.each([
  ["Cannot read properties of undefined (reading 'street')", "Cannot read properties of undefined (reading 'country')"],
  ["Cannot set properties of null (setting 'street')", "Cannot set properties of null (setting 'country')"],
  ["Cannot read property 'street' of undefined", "Cannot read property 'country' of undefined"],
  ["Cannot set property 'street' of undefined", "Cannot set property 'country' of undefined"],
  ['relation "carts" does not exist', 'relation "orders" does not exist'],
  ['relation "shop.carts" does not exist', 'relation "shop.orders" does not exist'],
  ['column "nickname" does not exist', 'column "avatar" does not exist'],
  ['column "name" of relation "carts" does not exist', 'column "name" of relation "orders" does not exist'],
  ["Cannot find module './mailer'", "Cannot find module 'sharp'"],
  ["Cannot find module '@/lib/mail/send'", "Cannot find module '@/lib/mail/queue'"],
  ["Cannot find module '../../lib/a'", "Cannot find module '../../lib/b'"],
  ["Cannot find package '@shop/icons' imported from /srv/a/b.js", "Cannot find package 'marked' imported from /srv/a/b.js"],
])("tells %j and %j apart", (a, b) => {
  const load = "load (/app/src/a.ts:1:1)";
  expect(value(a, load)).not.toBe(value(b, load));
  expect(value(a, load)).toBe(value(a, "load (/app/src/a.ts:7:7)"));
});

it.each([
  ["Cannot read properties of undefined (reading '0')", "Cannot read properties of undefined (reading '17')"],
  ["Cannot read properties of undefined (reading 'user_81')", "Cannot read properties of undefined (reading 'user_9')"],
  ["Cannot set properties of undefined (setting 'a1')", "Cannot set properties of undefined (setting 'b2')"],
  ['relation "checks_2026_01" does not exist', 'relation "checks_2026_02" does not exist'],
  ['column "day1" does not exist', 'column "day2" does not exist'],
  ["Cannot find module './chunk-81.js'", "Cannot find module './chunk-9f.js'"],
  ["Cannot find module '/srv/shop/dist/server.js'", "Cannot find module '/app/dist/server.js'"],
  ["Cannot find module '/server.js'", "Cannot find module '/main.js'"],
  ["Cannot find module 'C:\\shop\\server.js'", "Cannot find module 'D:\\work\\shop\\server.js'"],
  ["Cannot find module '\\\\nas\\shop\\server.js'", "Cannot find module '\\\\backup\\server.js'"],
  ["Cannot find module 'file:///srv/a.js'", "Cannot find module 'file:///app/a.js'"],
  ["User 'anna' not found", "User 'ben' not found"],
  ['Coupon "SPRING" has expired', 'Coupon "WINTER" has expired'],
])("still groups %j and %j", (a, b) => expect(value(a)).toBe(value(b)));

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
  expect(fingerprint({ message: "User 7 not found" })).toMatchObject({ version: 1, value: "842d1fc4f5f9e0239f00bf86863b84421e19709c5b09e1cb6ff21506b3326c00" });
});

describe("Hostile text of 32,000 characters", () => {
  const fill = (text: string) => text.repeat(Math.ceil(32_000 / text.length)).slice(0, 32_000);
  const pieces = [
    "a", "1", " ", "\t", "\n", "(", ")", ":", ":1", "/", "\\", ".", "-", "@", "a@", "a.", "'", "\"", "`", "' '", "0x", "f0", "<?>", "<?> ", "1.1.1.1:", "1, ", "code ", "a1", "/a", "ENOTFOUND ",
    "at ", "    at ", "at (", "at a (", "at a (/b", "    at a (/b.js:1:1)\n", "at async ", " [as ", "/src", "http://", "a://", "a@a.", "\u0000", "\ud800", "🎈",
    "(reading '", "(reading 'a", "(setting 'a')", "Cannot read property '", "relation \"", "relation \"a\" ", "column \"a", "column ", "Cannot find module '", "Cannot find module './a", "Cannot find package ",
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
