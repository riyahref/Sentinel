"use strict";

/**
 * Stands in for Groq in the stack test, on a network of its own. It checks the rules that the real one documents,
 * asks for tools once, and then writes a report about the first error it was shown.
 */
const http = require("http");

const KEY = process.env.FAKE_GROQ_KEY;

function answer(body) {
  const message = (content, calls) => ({
    choices: [{
      finish_reason: calls ? "tool_calls" : "stop",
      message: { role: "assistant", content, ...(calls && { tool_calls: calls.map(([name, args], n) => ({ id: `call_${n}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) }) },
    }],
    usage: { prompt_tokens: Math.ceil(JSON.stringify(body).length / 4), completion_tokens: 120 },
  });
  if (body.tools) {
    return body.messages.some(({ role }) => role === "tool") ? message("ready") : message("", [["get_check_history", { service: "SVC1", minutesBefore: 60 }]]);
  }
  const text = body.messages.map(({ content }) => content).join("\n");
  const id = /(E\d+): Error in SVC1/.exec(text)?.[1] ?? /(E\d+): Checks of SVC1/.exec(text)[1];
  return message(JSON.stringify({
    category: "application_bug", categoryEvidence: [id], summary: "Written by the stand-in model. <img src=x onerror=alert(1)> [a link](https://evil.example)", confidence: "medium",
    claims: [{ text: "The stand-in model read this", evidence: [id] }, { text: "INVENTED CLAIM", evidence: ["E99"] }],
    alternatives: [{ category: "bad_deploy", whyLessLikely: "No deploy was reported" }], nextSteps: [{ text: "Read the error", runbookEvidence: null }], missingEvidence: ["Server logs"],
  }));
}

http.createServer((req, res) => {
  let text = "";
  req.on("data", (chunk) => (text += chunk));
  req.on("end", () => {
    const refuse = (status, reason) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: reason, type: "invalid_request_error" } }));
    if (req.method !== "POST" || req.url !== "/openai/v1/chat/completions") return refuse(404, "path");
    if (req.headers.authorization !== `Bearer ${KEY}`) return refuse(401, "key");
    const body = JSON.parse(text);
    if (body.tools && body.response_format) return refuse(400, "tools and a schema together");
    if (!body.tools && body.response_format?.json_schema?.strict !== true) return refuse(400, "no strict schema");
    console.log(`request ${body.tools ? "with tools" : "for the report"}`);
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(answer(body)));
  });
}).listen(8080, () => console.log("ready"));
