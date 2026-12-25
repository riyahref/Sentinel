import http from "http";
import { AddressInfo } from "net";
import { GroqProvider } from "../groq";
import { ModelRequest, ProviderError } from "../provider";

type Handler = (body: any, res: http.ServerResponse, req: http.IncomingMessage) => void;
let handler: Handler;
const received: { body: any; headers: http.IncomingHttpHeaders; url?: string }[] = [];
const server = http.createServer((req, res) => {
  let text = "";
  req.on("data", (chunk) => (text += chunk));
  req.on("end", () => {
    received.push({ body: JSON.parse(text), headers: req.headers, url: req.url });
    handler(JSON.parse(text), res, req);
  });
});
let provider: GroqProvider;
const KEY = ["gsk", "test-key-of-this-file"].join("_");

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  provider = new GroqProvider(KEY, "openai/gpt-oss-120b", `http://127.0.0.1:${(server.address() as AddressInfo).port}/openai/v1/`, 300);
});
beforeEach(() => (received.length = 0));
afterAll(() => {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(resolve));
});

const request: ModelRequest = { messages: [{ role: "system", content: "rules" }, { role: "user", content: "evidence" }], maxOutputTokens: 100, temperature: 0.3 };
const never = new AbortController().signal;
const usage = { prompt_tokens: 50, completion_tokens: 7, prompt_tokens_details: { cached_tokens: 20 } };
const answer = (message: object, finish = "stop"): Handler => (_body, res) => res.end(JSON.stringify({ choices: [{ finish_reason: finish, message }], usage }));
const failure = (error: ProviderError) => [error.kind, error.options];
const send = (change: Partial<ModelRequest> = {}) => provider.send({ ...request, ...change }, never);
const refuse = (status: number, body = "", headers = {}): Handler => (_b, res) => res.writeHead(status, headers).end(body);

it("sends a strict schema without tools, or tools without a schema", async () => {
  handler = answer({ content: "{}" });
  await send({ schema: { name: "report", schema: { type: "object" } } });
  await send({ tools: [{ name: "get_issues", description: "d", parameters: { type: "object" } }] });
  expect(received[0]).toMatchObject({ url: "/openai/v1/chat/completions", headers: { authorization: `Bearer ${KEY}` } });
  expect(received[0].body).toEqual({
    model: "openai/gpt-oss-120b", messages: request.messages, max_completion_tokens: 100, temperature: 0.3, reasoning_effort: "low", include_reasoning: false,
    response_format: { type: "json_schema", json_schema: { name: "report", schema: { type: "object" }, strict: true } },
  });
  expect(received[1].body).toMatchObject({ tool_choice: "auto", tools: [{ type: "function", function: { name: "get_issues", description: "d", parameters: { type: "object" } } }] });
  expect(received[1].body).not.toHaveProperty("response_format");
});

it("reads answers, tool calls, cut-off answers and usage", async () => {
  handler = answer({ content: "hello" });
  expect(await send()).toEqual({ stop: "answer", text: "hello", toolCalls: [], usage: { input: 50, cached: 20, output: 7 } });
  handler = answer({ content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "get_issues", arguments: "{}" } }] }, "tool_calls");
  expect(await send()).toMatchObject({ stop: "tool_calls", text: "", toolCalls: [{ id: "c1", name: "get_issues", arguments: "{}" }] });
  handler = answer({ content: "{" }, "length");
  expect((await send()).stop).toBe("length");
});

it("sends tool results in the documented form", async () => {
  handler = answer({ content: "" });
  await send({ messages: [{ role: "assistant", content: "", toolCalls: [{ id: "c1", name: "t", arguments: "{}" }] }, { role: "tool", toolCallId: "c1", content: "E1: x" }] });
  expect(received[0].body.messages).toEqual([
    { role: "assistant", content: "", tool_calls: [{ id: "c1", type: "function", function: { name: "t", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "c1", content: "E1: x" },
  ]);
});

it("redacts every kind of message once more", async () => {
  handler = answer({ content: "" });
  const secret = "password=hunter2secret";
  await send({ messages: [
    { role: "system", content: secret }, { role: "user", content: secret }, { role: "tool", toolCallId: "c", content: secret },
    { role: "assistant", content: secret, toolCalls: [{ id: "c", name: "t", arguments: `{"q":"${secret}"}` }] },
  ] });
  expect(JSON.stringify(received[0].body)).not.toContain("hunter2secret");
});

it.each([
  ["429 with seconds", refuse(429, "", { "retry-after": "7" }), "rate_limited", { retryAfterMs: 7000 }],
  ["429 with a fraction", refuse(429, "", { "retry-after": "2.5" }), "rate_limited", { retryAfterMs: 2500 }],
  ["429 without a time", refuse(429), "rate_limited", { retryAfterMs: 60_000 }],
  ["a thrown away generation", refuse(400, '{"error":{"message":"x","failed_generation":"{"}}'), "invalid_output", { mayHaveCounted: true }],
  ["another 400", refuse(400, '{"error":{}}'), "rejected", {}],
  ["401", refuse(401), "rejected", {}], ["403", refuse(403), "rejected", {}], ["404", refuse(404), "rejected", {}], ["413", refuse(413), "rejected", {}],
  ["422", refuse(422), "rejected", {}], ["a redirect", refuse(302, "", { location: "http://127.0.0.1:1/" }), "rejected", {}],
  ["498", refuse(498), "unavailable", {}], ["500", refuse(500), "unavailable", {}], ["503", refuse(503), "unavailable", {}],
  ["no JSON", refuse(200, "<html>"), "invalid_output", { mayHaveCounted: true }], ["other JSON", refuse(200, '{"choices":[]}'), "invalid_output", { mayHaveCounted: true }],
  ["silence", () => {}, "timeout", { mayHaveCounted: true }],
  ["a lost connection", (_b: any, res: http.ServerResponse) => res.destroy(), "unavailable", { mayHaveCounted: true }],
] as [string, Handler, string, object][])("%s", async (_name, answerWith, kind, options) => {
  handler = answerWith;
  const error = await send().then(() => null, (thrown) => thrown);
  expect(failure(error)).toEqual([kind, options]);
  expect(error.message).not.toContain(KEY);
  expect(received).toHaveLength(1);
});

it("counts no tokens when nobody was there", async () => {
  const closed = http.createServer();
  await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
  const { port } = closed.address() as AddressInfo;
  await new Promise((resolve) => closed.close(resolve));
  const nobody = new GroqProvider(KEY, "m", `http://127.0.0.1:${port}`);
  expect(failure(await nobody.send(request, never).catch((error) => error))).toEqual(["unavailable", { mayHaveCounted: false }]);
});

it("can't reach the real address from a test", async () => {
  const real = new GroqProvider(KEY, "m", "https://api.groq.com/openai/v1");
  expect((await real.send(request, never).catch((error) => error)).kind).toBe("unavailable");
});

it("stops when it is told to", async () => {
  handler = () => {};
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 30);
  await expect(provider.send(request, stop.signal)).rejects.toMatchObject({ name: "AbortError" });
});
