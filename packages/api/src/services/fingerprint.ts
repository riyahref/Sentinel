import { createHash } from "crypto";

/** Raise it with every change of the result after a release, so old groups stay and new errors form new ones. */
export const FINGERPRINT_VERSION = 1;

const MAX_FRAMES = 2;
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

const SOURCE_FOLDERS = new Set(["src", "dist", "build", "out", "lib"]);
const EXTENSIONS = /\.(?:[cm]?[jt]sx?)$/;
/** A content hash that a bundler puts into the name, as in main.4be1aa07.js. */
const CONTENT_HASH = /[.-][0-9a-f]{8,64}$/;

function normalizeFile(location: string): string {
  const [path] = withoutPosition(location).replace(/\\/g, "/").split("?");
  const parts = path.split("/").filter((part) => part !== "" && part !== ".");
  const name = (parts.pop() ?? "").replace(EXTENSIONS, "").replace(CONTENT_HASH, "");
  // The first one, because "lib" can also be a folder within the source. /usr/src is the usual parent of /app.
  let source = parts.findIndex((part, index) => SOURCE_FOLDERS.has(part) && parts[index - 1] !== "usr");
  if (source === -1) source = parts.indexOf("app");
  return [...(source === -1 ? [] : parts.slice(source + 1)), name].join("/");
}

function normalizeFunction(name: string): string {
  let rest = name.trim();
  if (rest.startsWith("async ")) rest = rest.slice(6);
  const alias = rest.indexOf(" [as ");
  if (alias !== -1) rest = rest.slice(0, alias);
  // Without the receiver: V8 writes what the object is at run time, such as Proxy or Object, or nothing.
  return rest.slice(rest.lastIndexOf(".") + 1) || "<anonymous>";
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

/** Code that everything uses: helpers, storage and guards. An error thrown there says little without its caller. */
const SHARED_CODE = /(?:^|\/)(?:lib|libs|utils?|helpers?|common|shared|db|database|storage|queue|clients?)(?:\/|$)/;
const GUARD = /^(?:assert|ensure|require)/;
const isShared = (frame: Frame) => SHARED_CODE.test(frame.file) || GUARD.test(frame.function);

/** Where it was thrown, and for shared code also who called it. More would split a bug by the way that led to it. */
export function applicationFrames(stackTrace: string): Frame[] {
  const frames: Frame[] = [];
  for (const line of stackTrace.split("\n", MAX_LINES)) {
    const frame = parseFrame(line);
    const previous = frames[frames.length - 1];
    // Recursion adds nothing but its depth.
    if (!frame || (frame.function === previous?.function && frame.file === previous.file)) continue;
    frames.push(frame);
    if (frames.length === MAX_FRAMES || !isShared(frame)) break;
  }
  return frames;
}

/** Older clients send no type. A trace of V8 starts with it: "TypeError: x is not a function". */
function typeFromStack(stackTrace: string): string | null {
  return /^([A-Za-z_$][\w$.]{0,127})(?: \[[A-Z0-9_]{1,64}\])?(?::|\n|$)/.exec(stackTrace)?.[1] ?? null;
}

const inLetters = (digits: string) => digits.replace(/\d/g, (digit) => "abcdefghij"[Number(digit)]);

/**
 * Replaces what differs from one event to the next. Every pattern is a sequence of classes that don't
 * overlap with what follows, so none of them can backtrack for long.
 */
export function normalizeMessage(message: string): string {
  return message
    .slice(0, MAX_MESSAGE_LENGTH)
    .replace(/\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s"'<>]+/gi, "<?>")
    .replace(/[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,8}/g, "<?>")
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, "<?>")
    // Names from the code or the schema, in fixed messages of Postgres, V8 and Node.js. They tell two bugs apart.
    // One with a digit may be generated, and an absolute path depends on the server, so both are replaced below.
    .replace(/\b(constraint|relation|column) "([^"\n\d]{1,63})"/g, "$1 $2")
    .replace(/\((reading|setting) '([^'\n\d]{1,100})'\)/g, "($1 $2)")
    .replace(/\bCannot (read|set) property '([^'\n\d]{1,100})' of\b/g, "Cannot $1 property $2 of")
    // Without slashes, so the rule for paths leaves the name alone.
    .replace(/\bCannot find (module|package) '(?![/\\]|[a-z]:)([^'\n\d]{1,214})'/gi, (_all, kind: string, name: string) => `Cannot find ${kind} ${name.replace(/\//g, ":")}`)
    // An apostrophe within a word, as in "can't", doesn't open a quotation.
    .replace(/"[^"\n]*"|(?<!\w)'[^'\n]*'(?!\w)|`[^`\n]*`/g, "<?>")
    .replace(/(?<![\w.<])(?:\/[\w.@+-]{1,255}){2,}/g, "<?>")
    .replace(/\b(ENOTFOUND|EAI_AGAIN) [\w.-]+/g, "$1 <?>")
    // The port stays, because it tells which service was meant, unless the system picked it. Spelled in
    // letters, so the next rules leave it alone.
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}:(\d{1,5})\b/g, (_all, port: string) => (Number(port) < 32768 ? `<?> port ${inLetters(port)}` : "<?>"))
    // A status or exit code is the problem itself.
    .replace(/\b(status(?: code)?|http|smtp|exit(?:ed with)? code|errno|error(?: code)?):? (\d{1,5})\b/gi, (_all, word: string, code: string) => `${word} ${inLetters(code)}`)
    .replace(/\b(answered|responded with|returned) ([45]\d\d)\b/gi, (_all, word: string, code: string) => `${word} ${inLetters(code)}`)
    // Every word with a digit in it: numbers, sizes, hashes, UUIDs, order numbers.
    .replace(/[+-]?[\p{L}\d_]*\d[\p{L}\d_]*%?/gu, "<?>")
    // Several values in a row are one: dates, times, coordinates and lists.
    .replace(/<\?>(?:[\s.,:;/x-]{0,3}<\?>)+/g, "<?>")
    .replace(/\s+/g, " ")
    .trim();
}

/** The same bug should give the same value, and two bugs should not. */
export function fingerprint({ message, stackTrace, errorType }: ErrorToGroup): Fingerprint {
  const type = errorType || (stackTrace ? typeFromStack(stackTrace) : null);
  const frames = stackTrace ? applicationFrames(stackTrace) : [];
  const parts = [type, normalizeMessage(message), ...frames.map((frame) => `${frame.function}@${frame.file}`)];
  return {
    version: FINGERPRINT_VERSION,
    value: createHash("sha256").update(JSON.stringify(parts)).digest("hex"),
    errorType: type,
    frames,
  };
}
