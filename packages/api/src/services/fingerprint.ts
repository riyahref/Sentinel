import { createHash } from "crypto";

/** Raise it with every change of the result, so old groups stay and new errors form new ones. */
export const FINGERPRINT_VERSION = 1;

const MAX_FRAMES = 5;
/** Enough for the deepest useful trace. Bounds the work for a hostile one. */
const MAX_LINES = 200;
const MAX_LINE_LENGTH = 1000;
const MAX_MESSAGE_LENGTH = 2000;

export interface ErrorToGroup {
  message: string;
  stackTrace?: string | null;
  errorType?: string | null;
}

export interface Frame {
  /** `<anonymous>` for code without a name. */
  function: string;
  /** From the source folder on and without the extension, so folders and builds don't matter. */
  file: string;
}

export interface Fingerprint {
  version: number;
  value: string;
  errorType: string | null;
  /** The code of the application, innermost first. */
  frames: Frame[];
}

const isDigit = (char: string) => char >= "0" && char <= "9";

/** Removes ":line:column" or ":line" at the end. By hand, because it runs on text from outside. */
function withoutPosition(location: string): string {
  let end = location.length;
  for (let part = 0; part < 2; part++) {
    let at = end;
    while (at > 0 && isDigit(location[at - 1])) at--;
    if (at === end || location[at - 1] !== ":") break;
    end = at - 1;
  }
  return location.slice(0, end);
}

const SOURCE_FOLDERS = new Set(["src", "dist", "build", "lib", "out", "app"]);
const EXTENSIONS = /\.(?:[cm]?[jt]sx?)$/;
/** A content hash that a bundler puts into the name, as in main.4be1aa07.js. */
const CONTENT_HASH = /[.-][0-9a-f]{8,64}$/;

function normalizeFile(location: string): string {
  const [path] = withoutPosition(location).replace(/\\/g, "/").split("?");
  const parts = path.split("/").filter((part) => part !== "" && part !== ".");
  const name = (parts.pop() ?? "").replace(EXTENSIONS, "").replace(CONTENT_HASH, "");
  // The first one: "app" or "lib" can also be a folder within the source.
  const source = parts.findIndex((part) => SOURCE_FOLDERS.has(part));
  // The usual container folder /app comes before the real one.
  const start = parts[source] === "app" && SOURCE_FOLDERS.has(parts[source + 1]) ? source + 1 : source;
  return [...(source === -1 ? [] : parts.slice(start + 1)), name].join("/");
}

function normalizeFunction(name: string): string {
  let rest = name.trim();
  if (rest.startsWith("async ")) rest = rest.slice(6);
  const alias = rest.indexOf(" [as ");
  if (alias !== -1) rest = rest.slice(0, alias);
  return rest === "" || rest.endsWith("<anonymous>") ? "<anonymous>" : rest;
}

const isApplicationCode = (location: string) =>
  /[/\\]/.test(location) &&
  !location.startsWith("node:") &&
  !location.startsWith("internal/") &&
  !location.startsWith("eval at ") &&
  !/[/\\]node_modules[/\\]/.test(location);

/** Reads one line of a V8 stack trace. Null for everything else, and for code of Node.js and libraries. */
function parseFrame(line: string): Frame | null {
  const text = line.slice(0, MAX_LINE_LENGTH).trim();
  if (!text.startsWith("at ")) return null;
  const open = text.endsWith(")") ? text.indexOf(" (") : -1;
  const name = open === -1 ? "" : text.slice(3, open);
  let location = open === -1 ? text.slice(3) : text.slice(open + 2, -1);
  if (open === -1 && location.startsWith("async ")) location = location.slice(6);
  return isApplicationCode(location) ? { function: normalizeFunction(name), file: normalizeFile(location) } : null;
}

export function applicationFrames(stackTrace: string): Frame[] {
  const frames: Frame[] = [];
  for (const line of stackTrace.split("\n", MAX_LINES)) {
    const frame = parseFrame(line);
    const previous = frames[frames.length - 1];
    // Recursion adds nothing but its depth.
    if (!frame || (frame.function === previous?.function && frame.file === previous.file)) continue;
    frames.push(frame);
    if (frames.length === MAX_FRAMES) break;
  }
  return frames;
}

/** Older clients send no type. A trace of V8 starts with it: "TypeError: x is not a function". */
function typeFromStack(stackTrace: string): string | null {
  return /^([A-Za-z_$][\w$.]{0,127})(?: \[[A-Z0-9_]{1,64}\])?(?::|\n|$)/.exec(stackTrace)?.[1] ?? null;
}

/**
 * Replaces what differs from one event to the next. Every pattern is a sequence of classes that don't
 * overlap with what follows, so none of them can backtrack for long.
 */
export function normalizeMessage(message: string): string {
  return message
    .slice(0, MAX_MESSAGE_LENGTH)
    .replace(/\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s"'<>]+/gi, "<url>")
    .replace(/[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,8}/g, "<email>")
    // The port stays: it tells which service refuses a connection.
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?=:\d{1,5}\b)/g, "<address>")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<uuid>")
    // An apostrophe within a word, as in "can't", doesn't open a quotation.
    .replace(/"[^"\n]*"|(?<!\w)'[^'\n]*'(?!\w)|`[^`\n]*`/g, "<value>")
    .replace(/\b(?:0x[0-9a-f]+|(?=[a-f]*[0-9])[0-9a-f]{8,})\b/gi, "<hex>")
    .replace(/(?<!<address>:\d{0,4})-?\d+(?:[.,]\d+)*/g, "<number>")
    .replace(/\s+/g, " ")
    .trim();
}

/** The same bug should give the same value, and two bugs should not. */
export function fingerprint({ message, stackTrace, errorType }: ErrorToGroup): Fingerprint {
  const type = errorType || (stackTrace ? typeFromStack(stackTrace) : null);
  const frames = stackTrace ? applicationFrames(stackTrace) : [];
  const parts =
    frames.length > 0
      ? ["frames", type, ...frames.map((frame) => `${frame.function}@${frame.file}`)]
      : ["message", type, normalizeMessage(message)];
  return {
    version: FINGERPRINT_VERSION,
    value: createHash("sha256").update(JSON.stringify(parts)).digest("hex"),
    errorType: type,
    frames,
  };
}
