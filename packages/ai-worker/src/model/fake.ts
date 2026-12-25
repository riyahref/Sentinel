import { ModelProvider, ModelReply, ModelRequest, ToolCall, estimateTokens } from "./provider";
import { GroqProvider } from "./groq";

export type ScriptedReply = Partial<ModelReply> | Error;
export type Script = (request: ModelRequest, n: number, signal: AbortSignal) => ScriptedReply | Promise<ScriptedReply>;

/** Answers from a script instead of a model. For tests and for trying the eval runner; the worker never uses it. */
export class FakeProvider implements ModelProvider {
  readonly model = "fake";
  /** Every request as it would have been sent. */
  readonly sent: string[] = [];
  private readonly wire = new GroqProvider("no-key", "fake", "http://fake.invalid");

  constructor(private readonly script: Script) {}

  body(request: ModelRequest): string {
    return this.wire.body(request);
  }

  async send(request: ModelRequest, signal: AbortSignal): Promise<ModelReply> {
    const body = this.body(request);
    this.sent.push(body);
    const reply = await this.script(request, this.sent.length, signal);
    if (reply instanceof Error) throw reply;
    const { text = "", toolCalls = [] } = reply;
    return {
      stop: toolCalls.length > 0 ? "tool_calls" : "answer",
      text,
      toolCalls,
      usage: { input: estimateTokens(body), cached: 0, output: estimateTokens(text + JSON.stringify(toolCalls)) },
      ...reply,
    };
  }
}

let calls = 0;
export const toolCall = (name: string, args: unknown): ToolCall => ({
  id: `call_${++calls}`,
  name,
  arguments: typeof args === "string" ? args : JSON.stringify(args),
});
