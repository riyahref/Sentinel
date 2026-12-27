import { cleanText, redact } from "../redact";

// Built at run time, so a secret scanner doesn't mistake this file for a leak.
const join = (...parts: string[]) => parts.join("");

describe("redact", () => {
  it.each([
    ["a password in a URL", join("connect postgres://shop:", "hunter2secret@db.internal:5432/shop failed"), "hunter2secret"],
    ["a user without a password", "redis://sometoken@cache:6379", "sometoken"],
    ["an authorization header", "Authorization: Bearer abc.def-123", "abc.def-123"],
    ["basic authentication", "sent Basic dXNlcjpwYXNz", "dXNlcjpwYXNz"],
    ["a JWT", `token was ${join("eyJ", "hbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl")}`, "c2lnbmF0dXJl"],
    ["a provider key", `using ${join("gsk", "_", "A1b2C3d4E5f6G7h8")}`, "A1b2C3d4E5f6G7h8"],
    ["a GitHub token", join("ghp", "_", "A1b2C3d4E5f6G7h8I9j0"), "A1b2C3d4E5f6G7h8I9j0"],
    ["an AWS key", join("AKIA", "IOSFODNN7EXAMPLE"), "IOSFODNN7EXAMPLE"],
    ["a Slack webhook", join("https://hooks.slack.com/", "services/T000/B000/XXXX"), "T000"],
    ["password=", "password=correct-horse; retry", "correct-horse"],
    ["a JSON secret", '{"api_key": "value with spaces", "x": 1}', "value with spaces"],
    ["a service key header", "X-Sentinel-Key: 0a1b2c", "0a1b2c"],
    ["a secret in JSON inside JSON", String.raw`{"body":"{\"password\":\"hunter two\",\"x\":1}"}`, "hunter"],
    ["the end of a secret with a quote in it", String.raw`{"password": "abc\"rest-of-it"}`, "rest-of-it"],
    ["a secret cut before its last quote", 'secret: "half of', "half"],
    ["a secret key", "secretKey: 'k3y'", "k3y"],
    ["another kind of authorization", "Authorization: ApiKey 12ab34", "12ab34"],
    ["a Google key", join("AI", "zaSyA1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q"), "SyA1b2C3"],
    ["a password with an @ in a URL", join("mysql://shop:", "p@ss@db.internal/shop"), "ss@db"],
    ["a sign-in code", "/callback?code=4f9a&state=1", "4f9a"],
    ["a token in a query", "/reset?token=xyz789&next=/", "xyz789"],
    ["a session cookie", "Cookie: sid=s3ss10n", "s3ss10n"],
    ["an email", "no account for jane.doe+shop@mail.example.com", "jane.doe"],
    ["an IPv4 address", "connect ECONNREFUSED 10.1.2.3:5432", "10.1.2.3"],
    ["an IPv6 address", "connect to 2001:db8::ff00:42:8329 failed", "8329"],
    ["the IPv6 loopback", "listen on ::1 failed", "::1"],
    ["a card number", "card 4111 1111 1111 1111 declined", "1111"],
    ["a phone number", "call +49 170 1234567", "1234567"],
    ["a long number", "customer 123456789", "123456789"],
    ["a UUID", "order 0b7e6a52-1c1d-4b8e-9d57-1a2b3c4d5e6f", "1a2b3c4d5e6f"],
    ["random text", "ends in a8F3kd92Lq0ZxT7vB5nM1cR6yH4wJ2pE now", "a8F3kd92Lq0"],
    ["a private key", join("-----BEGIN RSA ", "PRIVATE KEY-----\nMIIabc\n-----END RSA ", "PRIVATE KEY-----"), "MIIabc"],
  ])("removes %s", (_name, text, secret) => {
    expect(redact(text)).not.toContain(secret);
    // A second pass finds nothing more, so redacting twice does no harm.
    expect(redact(redact(text))).toBe(redact(text));
  });

  it.each([
    "TypeError: Cannot read properties of undefined (reading 'currency')",
    'relation "orders" does not exist',
    "at checkout (/app/src/shop/checkout.js:11:22)",
    "2026-12-25T10:49:50.396Z",
    "Expected status code 200, got 503",
    "getaddrinfo ENOTFOUND payments.internal",
    "connect failed, code: ECONNREFUSED",
    "Unexpected token < in JSON at position 0",
    "password authentication failed for user",
    "std::bad_alloc in worker 7 after 1500ms",
    "E12 deploy 2026.12.23-1 (db6ba4f)",
  ])("keeps %s", (text) => {
    expect(redact(text)).toBe(text);
  });

  it("stays quick on hostile text", () => {
    for (const piece of ["a", "a:", "1 ", "a@", "a.", "password=", "://", "1.", "eyJ", "-----BEGIN ", "0:", "::", "a1", "bearer ", "password=\\", 'token:"\\', "authorization: a ", "?code="]) {
      const started = performance.now();
      redact(piece.repeat(20_000 / piece.length));
      expect([piece, performance.now() - started < 1000]).toEqual([piece, true]);
    }
  });
});

describe("cleanText", () => {
  it("removes invisible characters", () => {
    expect(cleanText("\u202Eevil\u202C \u001b[2J text", 100)).toBe("evil   [2J text");
  });

  it("cuts after redacting", () => {
    expect(cleanText(`${"x".repeat(20)} password=abcdefghij`, 34)).not.toContain("abc");
    expect(cleanText("x".repeat(50), 10)).toBe(`${"x".repeat(9)}…`);
  });
});
