import type { Tone } from "@/components/ui/Status";
import type { IncidentOverview, Service } from "./api";

/** As in the API: a check that takes longer than this counts as slow. */
const SLOW_MS = 1000;

export type StatusFilter = "all" | "down" | "attention" | "unknown" | "working";

interface Described {
  tone: Tone;
  label: string;
  group: Exclude<StatusFilter, "all">;
}

/** The API's four states in words that need no explanation. */
export function describeService({ status, latestCheck }: Pick<Service, "status" | "latestCheck">): Described {
  switch (status) {
    case "DOWN":
      return { tone: "bad", label: "Down", group: "down" };
    case "DEGRADED":
      return { tone: "warn", label: (latestCheck?.latency_ms ?? 0) > SLOW_MS ? "Slow" : "Recovering", group: "attention" };
    case "UNKNOWN":
      return { tone: "none", label: "No recent checks", group: "unknown" };
    default:
      return { tone: "ok", label: "Working", group: "working" };
  }
}

/** After a check, by the rule of the API. An open incident keeps a service from counting as working. */
export const statusAfterCheck = (check: { success: boolean; latencyMs: number }, hasOpenIncident: boolean): Service["status"] =>
  !check.success ? "DOWN" : check.latencyMs > SLOW_MS || hasOpenIncident ? "DEGRADED" : "UP";

const ORDER: Record<Service["status"], number> = { DOWN: 0, DEGRADED: 1, UNKNOWN: 2, UP: 3 };
export const byUrgency = (a: Service, b: Service) => ORDER[a.status] - ORDER[b.status] || a.name.localeCompare(b.name);

const listNames = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const say = (services: Service[], one: string, many: string) =>
  services.length > 2 ? `${services.length} services ${many}` : `${listNames(services.map(({ name }) => name))} ${services.length === 1 ? one : many}`;

/** One sentence about everything, and a second one with the rest. */
export function describeOverall(services: Service[], incidents: IncidentOverview[]): { tone: Tone; headline: string; detail: string } {
  const inState = (...labels: string[]) => services.filter((service) => labels.includes(describeService(service).label));
  const down = inState("Down");
  const slow = inState("Slow");
  const recovering = inState("Recovering");
  const unknown = inState("No recent checks");
  const working = inState("Working");

  const problems = [
    { tone: "bad" as const, found: down, text: () => say(down, "is down", "are down") },
    { tone: "warn" as const, found: slow, text: () => say(slow, "is slow", "are slow") },
    { tone: "warn" as const, found: recovering, text: () => say(recovering, "is recovering", "are recovering") },
    { tone: "none" as const, found: unknown, text: () => say(unknown, "has no recent checks", "have no recent checks") },
  ].filter(({ found }) => found.length > 0);

  const total = services.length;
  if (problems.length === 0) {
    return {
      tone: "ok",
      headline: total === 1 ? `${services[0].name} is working` : `All ${total} services are working`,
      detail: incidents.length === 0 ? "There are no open incidents." : "",
    };
  }
  const [first, ...others] = problems;
  const rest = working.length === 0 ? "" : `${working.length === total - first.found.length && others.length === 0 ? "The other " : ""}${working.length} ${working.length === 1 ? "service is" : "services are"} working.`;
  return { tone: first.tone, headline: first.text(), detail: [...others.map(({ text }) => `${text()}.`), rest].filter(Boolean).join(" ") };
}
