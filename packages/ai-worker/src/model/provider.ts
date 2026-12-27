export interface ToolCall {
  id: string;
  name: string;
  /** JSON as text, exactly as the model wrote it. It may be invalid. */
  arguments: string;
}

export type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; toolCalls: ToolCall[] }
  | { role: "tool"; toolCallId: string; content: string };

export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON schema of the arguments. */
  parameters: Record<string, unknown>;
}

export interface ModelRequest {
  messages: Message[];
  /** A request has tools or a schema, never both: the provider doesn't support them together. */
  tools?: ToolDefinition[];
  schema?: { name: string; schema: Record<string, unknown> };
  maxOutputTokens: number;
  temperature: number;
}

export interface TokenUsage {
  input: number;
  /** Part of `input`. */
  cached: number;
  output: number;
}

export interface ModelReply {
  /** `length`: the output limit cut it off. */
  stop: "answer" | "tool_calls" | "length";
  text: string;
  toolCalls: ToolCall[];
  usage: TokenUsage;
}

export type ProviderErrorKind =
  /** Too many requests. `retryAfterMs` says when to come back. */
  | "rate_limited"
  /** The model wrote something the provider itself threw away. */
  | "invalid_output"
  /** Key, model or request refused. Repeating it can't help. */
  | "rejected"
  | "unavailable"
  | "timeout";

export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    /** Never holds the key or anything that was sent. */
    message: string,
    readonly options: { retryAfterMs?: number; /** Whether the tokens may have been used. */ mayHaveCounted?: boolean } = {}
  ) {
    super(message);
  }
}

export interface ModelProvider {
  readonly model: string;
  /** One HTTP request, without retries of its own, so every request can be booked. Throws a ProviderError. */
  send(request: ModelRequest, signal: AbortSignal): Promise<ModelReply>;
  /** The body as it would be sent, to estimate its size. */
  body(request: ModelRequest): string;
}

/**
 * Nothing here can count tokens exactly without the model's own word list. English has about 4 bytes in a token,
 * and IDs, times and JSON about 3, so 3 is on the safe side. The provider's own count replaces it afterwards.
 */
export const estimateTokens = (text: string) => Math.ceil(Buffer.byteLength(text) / 3);
