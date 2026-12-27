import http from "http";
import { AddressInfo } from "net";
import { createSentinelMiddleware } from "..";

interface Report {
  path?: string;
  key: unknown;
  body: Record<string, unknown>;
}

/** Lets the middleware report one error to a stand-in for Sentinel, and returns what arrived. */
async function reportOf(error: unknown, config: { release?: string } = {}): Promise<Report> {
  let received: (report: Report) => void;
  const report = new Promise<Report>((resolve) => (received = resolve));
  const sentinel = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      res.writeHead(201).end("{}");
      received({ path: req.url, key: req.headers["x-sentinel-key"], body: JSON.parse(body) });
    });
  });
  await new Promise<void>((resolve) => sentinel.listen(0, "127.0.0.1", resolve));
  const next = jest.fn();
  createSentinelMiddleware({
    sentinelUrl: `http://127.0.0.1:${(sentinel.address() as AddressInfo).port}/`,
    apiKey: "test-key",
    ...config,
  })(error, { originalUrl: "/checkout" } as any, {} as any, next);
  expect(next).toHaveBeenCalledWith(error);
  const result = await report;
  await new Promise((resolve) => sentinel.close(resolve));
  return result;
}

afterEach(() => {
  delete process.env.SENTINEL_RELEASE;
});

/** The contract existing SDK users rely on: path, header and fields. */
it("reports an error without blocking the next handler", async () => {
  const error = new TypeError("Payment failed");
  expect(await reportOf(error)).toEqual({
    path: "/v1/errors",
    key: "test-key",
    body: {
      occurredAt: expect.any(String),
      route: "/checkout",
      message: "Payment failed",
      stackTrace: error.stack,
      errorType: "TypeError",
    },
  });
});

it("reports the release from the settings, or else from the environment", async () => {
  process.env.SENTINEL_RELEASE = "1.0.0";
  expect((await reportOf(new Error("x"))).body.release).toBe("1.0.0");
  expect((await reportOf(new Error("x"), { release: "2.0.0" })).body.release).toBe("2.0.0");
});

it("sends no type for something that isn't an Error, or whose name isn't text", async () => {
  const odd = Object.assign(new Error("odd"), { name: 7 });
  expect((await reportOf("just text")).body).toEqual({ occurredAt: expect.any(String), route: "/checkout", message: "just text", stackTrace: null });
  expect((await reportOf(odd)).body).not.toHaveProperty("errorType");
});
