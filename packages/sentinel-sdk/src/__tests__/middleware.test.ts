import http from "http";
import { AddressInfo } from "net";
import { createSentinelMiddleware } from "..";

/** The contract existing SDK users rely on: path, header and fields. */
it("reports an error without blocking the next handler", async () => {
  let resolveReport: (report: { path?: string; key: unknown; body: any }) => void;
  const report = new Promise<{ path?: string; key: unknown; body: any }>((resolve) => {
    resolveReport = resolve;
  });
  const sentinel = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      res.writeHead(201).end("{}");
      resolveReport({ path: req.url, key: req.headers["x-sentinel-key"], body: JSON.parse(body) });
    });
  });
  await new Promise<void>((resolve) => sentinel.listen(0, "127.0.0.1", resolve));

  const error = new Error("Payment failed");
  const next = jest.fn();
  createSentinelMiddleware({
    sentinelUrl: `http://127.0.0.1:${(sentinel.address() as AddressInfo).port}/`,
    apiKey: "test-key",
  })(error, { originalUrl: "/checkout" } as any, {} as any, next);

  expect(next).toHaveBeenCalledWith(error);
  expect(await report).toEqual({
    path: "/v1/errors",
    key: "test-key",
    body: {
      occurredAt: expect.any(String),
      route: "/checkout",
      message: "Payment failed",
      stackTrace: error.stack,
    },
  });
  await new Promise((resolve) => sentinel.close(resolve));
});
