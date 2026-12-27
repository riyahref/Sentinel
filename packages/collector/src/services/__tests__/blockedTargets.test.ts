import { CheckResultInput } from "@sentinel/shared";

// Read when the modules below are first imported.
process.env.MONITOR_ALLOWED_PRIVATE_CIDRS = "127.0.0.1/32";

import { setUpCollector, until } from "./testTarget";

const test = setUpCollector();

async function check(urls: string[], timeoutMs = 2000): Promise<CheckResultInput[]> {
  const ids = await test.addServices(urls, { timeoutMs });
  test.start();
  await until("all results", async () => (await test.results()).length >= urls.length);
  const results = new Map((await test.results()).map((result) => [result.serviceId, result]));
  return ids.map((id) => results.get(id)!);
}

it("E4: refuses blocked addresses stored earlier, and says why without naming the address", async () => {
  const urls = [
    "http://169.254.169.254/latest/meta-data/",
    "http://2852039166/",
    "http://[::ffff:a9fe:a9fe]/",
    "http://10.0.0.5/",
    process.env.DATABASE_URL!.replace(/^.*@(.*)\/.*$/, "http://$1/"),
  ];
  const results = await check(urls);
  for (const result of results) {
    expect(result).toMatchObject({ success: false, statusCode: null, errorCode: "TARGET_NOT_ALLOWED" });
    expect(result.errorMessage).toMatch(/^Target is not allowed: /);
    expect(result.errorMessage).not.toMatch(/\d/);
  }
  expect(results[4].errorMessage).toContain("Sentinel's own database");
});

it("E4: refuses a redirect to a blocked address", async () => {
  test.handler = (_req, res) => res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" }).end();
  const [result] = await check([test.base]);
  expect(result).toMatchObject({ success: false, statusCode: null, errorMessage: expect.stringMatching(/^Target is not allowed/) });
});

it("still checks an allowed target and reports the usual failures", async () => {
  test.handler = (req, res) => {
    if (req.url === "/slow") return;
    res.writeHead(req.url === "/broken" ? 500 : 200).end();
  };
  const [good, broken, slow, refused] = await check([test.base, `${test.base}/broken`, `${test.base}/slow`, "http://127.0.0.1:1/"], 300);
  expect(good).toMatchObject({ success: true, statusCode: 200, errorMessage: null });
  expect(broken).toMatchObject({ success: false, statusCode: 500, errorMessage: "Expected status code 200, got 500", errorCode: null });
  expect(slow).toMatchObject({ success: false, statusCode: null, errorMessage: "Request timed out after 300ms", errorCode: "ETIMEDOUT" });
  expect(refused).toMatchObject({ success: false, statusCode: null, errorMessage: "Request failed (ECONNREFUSED)", errorCode: "ECONNREFUSED" });
});

it("never has more than 5 requests open to one host", async () => {
  let open = 0;
  let most = 0;
  test.handler = (_req, res) => {
    most = Math.max(most, ++open);
    setTimeout(() => res.writeHead(200).end(() => open--), 100);
  };
  const results = await check(Array.from({ length: 12 }, (_, n) => `${test.base}/${n}`));
  expect(results.every((result) => result.success)).toBe(true);
  expect(most).toBe(5);
});

it("reports why a name or a certificate failed", async () => {
  const [unknown, plain] = await check(["http://not-registered.invalid/", `https://127.0.0.1:${test.port}/`]);
  expect(unknown).toMatchObject({ success: false, errorCode: "ENOTFOUND", errorMessage: "Request failed (ENOTFOUND)" });
  expect(plain).toMatchObject({ success: false, statusCode: null, errorCode: expect.stringMatching(/SSL|EPROTO|TLS/) });
});
