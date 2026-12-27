const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const own = new Intl.DateTimeFormat().resolvedOptions().locale;
/** The reader's own way to write dates and numbers, if it is English like the rest of the page. */
export const LOCALE = own.startsWith("en") ? own : "en-GB";

export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString(LOCALE)} ${count === 1 ? one : many}`;

/** "45 min", "3 h 20 min", "2 days 4 h". */
export function formatDuration(ms: number): string {
  const time = Math.max(0, ms);
  if (time < MINUTE) return `${Math.round(time / 1000)} s`;
  if (time < HOUR) return `${Math.floor(time / MINUTE)} min`;
  const [big, small] = time < DAY
    ? [`${Math.floor(time / HOUR)} h`, `${Math.floor((time % HOUR) / MINUTE)} min`]
    : [plural(Math.floor(time / DAY), "day"), `${Math.floor((time % DAY) / HOUR)} h`];
  return small.startsWith("0 ") ? big : `${big} ${small}`;
}

/** Only as exact as anybody needs: "just now", "40 s ago", "5 min ago". */
export function formatAgo(at: string, now: number): string {
  const ms = now - Date.parse(at);
  if (ms < 10_000) return "just now";
  if (ms < MINUTE) return `${Math.floor(ms / 10_000) * 10} s ago`;
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} min ago`;
  return ms < DAY ? `${Math.floor(ms / HOUR)} h ago` : `${plural(Math.floor(ms / DAY), "day")} ago`;
}

const isSameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const clock = (at: Date) => at.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });

/** "today at 14:02", "yesterday at 09:10", "18 Dec at 14:02". */
export function formatMoment(value: string, now = new Date()): string {
  const at = new Date(value);
  if (isSameDay(at, now)) return `today at ${clock(at)}`;
  if (isSameDay(at, new Date(now.getTime() - DAY))) return `yesterday at ${clock(at)}`;
  const year = at.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return `${at.toLocaleDateString(LOCALE, { day: "numeric", month: "short", year })} at ${clock(at)}`;
}

const EXACT = new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium", timeStyle: "medium" });
export const formatExact = (value: string) => EXACT.format(new Date(value));

/** Never rounded up to 100%, because then a failed check would be hidden. */
export function formatShare(ok: number, total: number): string {
  return `${Math.floor((ok / total) * 10_000) / 100}%`;
}

export const formatMs = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 9950 ? 1 : 0)} s`);

/** What to tell a person. A failed fetch says "Failed to fetch", which helps nobody. */
export function messageOf(error: unknown, fallback = "Something went wrong. Try again."): string {
  if (error instanceof TypeError) return "Sentinel can't be reached. Check your connection and try again.";
  return error instanceof Error && error.message ? error.message : fallback;
}

/** Percent from the API. "–" when no check ran. */
export const formatUptimeShort = (percent: number | null | undefined) => (percent === null || percent === undefined ? "–" : percent === 100 ? "100%" : `${percent.toFixed(2)}%`);
