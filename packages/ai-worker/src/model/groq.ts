import { z } from "zod";
import { redact } from "../evidence/redact";
import { Message, ModelProvider, ModelReply, ModelRequest, ProviderError } from "./provider";

const LONGEST_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RETRY_AFTER_MS = 60_000;

const replySchema = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z.array(z.object({ id: z.string(), function: z.object({ name: z.string(), arguments: z.string() }) })).nullish(),
        }),
      })
    )
    .min(1),
  usage: z.object({
    prompt_tokens: z.number().int().min(0),
    completion_tokens: z.number().int().min(0),
    prompt_tokens_details: z.object({ cached_tokens: z.number().int().min(0).nullish() }).nullish(),
  }),
});

/** Seconds, also with a fraction, or a date. */
function readRetryAfter(value: string | null): number {
  const ms = value === null ? NaN : /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(ms) ? Math.min(Math.max(Math.ceil(ms), 1000), LONGEST_RETRY_AFTER_MS) : DEFAULT_RETRY_AFTER_MS;
}

/** Evidence is redacted when it is read. This second pass covers whatever else ends up in a message. */
function toWire(message: Message): Record<string, unknown> {
  const content = redact(message.content);
  if (message.role === "tool") return { role: "tool", tool_call_id: message.toolCallId, content };
  if (message.role !== "assistant") return { role: message.role, content };
  return {
    role: "assistant",
    content,
    tool_calls: message.toolCalls.map((call) => ({ id: call.id, type: "function", function: { name: call.name, arguments: redact(call.arguments) } })),
  };
}

/**
 * Groq's chat completions, as documented at https://console.groq.com/docs/api-reference#chat-create. Tools and a
 * strict schema can't be combined in one request there.
 */
export class GroqProvider implements ModelProvider {
  private readonly url: string;

  constructor(private readonly apiKey: string, readonly model: string, baseUrl: string, private readonly timeoutMs = 60_000) {
    this.url = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  }

  body({ messages, tools, schema, maxOutputTokens, temperature }: ModelRequest): string {
    return JSON.stringify({
      model: this.model,
      messages: messages.map(toWire),
      max_completion_tokens: maxOutputTokens,
      temperature,
      reasoning_effort: "low",
      include_reasoning: false,
      ...(tools && { tools: tools.map((tool) => ({ type: "function", function: tool })), tool_choice: "auto" }),
      ...(schema && { response_format: { type: "json_schema", json_schema: { ...schema, strict: true } } }),
    });
  }

  async send(request: ModelRequest, signal: AbortSignal): Promise<ModelReply> {
    let response: Response;
    let text: string;
    try {
      response = await fetch(this.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.apiKey}` },
        body: this.body(request),
        // Following one would hand the key to another host.
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]),
      });
      text = await response.text();
    } catch (error) {
      if (signal.aborted) throw error;
      const { name, cause } = error as { name?: string; cause?: { code?: unknown } };
      if (name === "TimeoutError") throw new ProviderError("timeout", "The model didn't answer in time", { mayHaveCounted: true });
      const code = typeof cause?.code === "string" ? cause.code : "";
      const neverSent = /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|UND_ERR_CONNECT_TIMEOUT|EHOSTUNREACH|ENETUNREACH|CERT_|ERR_TLS)/.test(code);
      throw new ProviderError("unavailable", `The model can't be reached${code && ` (${code})`}`, { mayHaveCounted: !neverSent });
    }
    if (!response.ok) throw this.errorOf(response, text);
    return this.read(text);
  }

  /** The status alone, because the provider's own text can repeat what was sent. */
  private errorOf(response: Response, text: string): ProviderError {
    const { status } = response;
    const message = `The model's provider answered ${status}`;
    if (status === 429) return new ProviderError("rate_limited", message, { retryAfterMs: readRetryAfter(response.headers.get("retry-after")) });
    if (status === 400 && text.includes("failed_generation")) return new ProviderError("invalid_output", message, { mayHaveCounted: true });
    if (status >= 500 || status === 498 || status === 408) return new ProviderError("unavailable", message);
    return new ProviderError("rejected", message);
  }

  private read(text: string): ModelReply {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    const parsed = replySchema.safeParse(json);
    if (!parsed.success) throw new ProviderError("invalid_output", "The model's provider sent an unknown answer", { mayHaveCounted: true });
    const { choices: [{ finish_reason: finish, message }], usage } = parsed.data;
    const toolCalls = (message.tool_calls ?? []).map(({ id, function: { name, arguments: args } }) => ({ id, name, arguments: args }));
    return {
      stop: finish === "length" ? "length" : toolCalls.length > 0 ? "tool_calls" : "answer",
      text: message.content ?? "",
      toolCalls,
      usage: { input: usage.prompt_tokens, cached: usage.prompt_tokens_details?.cached_tokens ?? 0, output: usage.completion_tokens },
    };
  }
}
