import React from "react";

type Part = { kind: "heading" | "text" | "item" | "code"; lines: string[]; marker?: string };

const HEADING = /^#{1,6}\s+(.+)$/;
const ITEM = /^(?:([-*])|(\d{1,3}[.)]))\s+(.+)$/;

/** Only the few signs of Markdown that people use for steps. Everything else stays as it was typed. */
export function readParts(text: string): Part[] {
  const parts: Part[] = [];
  let isFenced = false;
  let isNew = true;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const last = parts.at(-1);
    if (/^\s*```/.test(line)) {
      isFenced = !isFenced;
      if (isFenced) parts.push({ kind: "code", lines: [] });
      isNew = true;
    } else if (isFenced) {
      last!.lines.push(line);
    } else if (line.trim() === "") {
      isNew = true;
    } else if (/^( {3,}|\t)/.test(line)) {
      // Indented lines continue a step, or are a command after an empty line.
      if (last?.kind === "code" || (last?.kind === "item" && !isNew)) last.lines.push(line.trim());
      else parts.push({ kind: "code", lines: [line.trim()] });
      isNew = false;
    } else if (HEADING.test(line)) {
      parts.push({ kind: "heading", lines: [HEADING.exec(line)![1]] });
      isNew = true;
    } else if (ITEM.test(line)) {
      const [, bullet, number, rest] = ITEM.exec(line)!;
      parts.push({ kind: "item", marker: bullet ? "•" : number, lines: [rest] });
      isNew = false;
    } else if (!isNew && last && (last.kind === "text" || last.kind === "item")) {
      last.lines.push(line);
    } else {
      parts.push({ kind: "text", lines: [line] });
      isNew = false;
    }
  }
  return parts;
}

/** Makes elements of its own and never HTML, so whatever is written in a runbook stays text. */
export function RunbookText({ text, title }: { text: string; title: string }) {
  const parts = readParts(text);
  // Many repeat their title at the top.
  if (parts[0]?.kind === "heading" && parts[0].lines[0].trim() === title.trim()) parts.shift();
  return (
    <div className="space-y-3 break-words leading-relaxed">
      {parts.map(({ kind, lines, marker }, index) => {
        const content = lines.join("\n");
        if (kind === "heading") return <h2 key={index} className="pt-3 text-lg font-medium first:pt-0">{content}</h2>;
        if (kind === "code") return <pre key={index} tabIndex={0} aria-label="Command" className="overflow-x-auto rounded-md border border-line bg-canvas px-4 py-3 font-mono text-[13px]">{content}</pre>;
        if (kind === "item") {
          return (
            <p key={index} className="flex gap-3">
              <span className="min-w-[1.25rem] shrink-0 text-muted">{marker}</span>
              <span className="min-w-0 whitespace-pre-wrap">{content}</span>
            </p>
          );
        }
        return <p key={index} className="whitespace-pre-wrap">{content}</p>;
      })}
    </div>
  );
}
